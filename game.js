import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://rqfisrtzlpasuhsjkrki.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJxZmlzcnR6bHBhc3Voc2prcmtpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxMDQ3NjcsImV4cCI6MjExMjY4MDc2N30.SX9P5E9z7KiSq4kWn9wGF8wFLsNRzQCl2kYQkYSa5_o";
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const authView = document.querySelector("#auth-view");
const characterView = document.querySelector("#character-view");
const gameView = document.querySelector("#game-view");
const authForm = document.querySelector("#auth-form");
const authMessage = document.querySelector("#message");
const characterForm = document.querySelector("#character-form");
const characterMessage = document.querySelector("#character-message");
const characterSubmit = document.querySelector("#character-submit");
const gameMessage = document.querySelector("#game-message");
const worldItemsElement = document.querySelector("#world-items");
const playersLayer = document.querySelector("#players-layer");
const inventoryGrid = document.querySelector("#inventory-grid");
const itemDescription = document.querySelector("#item-description");
const dropButton = document.querySelector("#drop-button");
const playArea = document.querySelector("#play-area");

let currentSession = null;
let currentCharacter = null;
let currentInventory = [];
let itemDefinitions = new Map();
let selectedSlot = null;
let gameChannel = null;
let positionSaveTimer = null;
let presenceTrackTimer = null;
let positionSaveQueue = Promise.resolve();
let worldRefreshTimer = null;
let inventoryRefreshTimer = null;
const playerMarkers = new Map();

function showMessage(element, text, type = "") {
  element.textContent = text;
  element.dataset.type = type;
}

function describeError(error) {
  const message = error?.message || "";
  const code = error?.code || "";

  if (message.includes("ITEM_UNAVAILABLE")) return "Vật phẩm này vừa được người khác nhặt mất.";
  if (message.includes("INVENTORY_FULL")) return "Hành trang đã đầy, hãy quăng bớt một món.";
  if (message.includes("CHARACTER_REQUIRED")) return "Chưa tìm thấy nhân vật. Hãy tạo nhân vật trước.";
  if (message.includes("EMPTY_SLOT")) return "Ô này không còn vật phẩm để quăng.";
  if (message.includes("INVALID_SLOT") || message.includes("INVALID_POSITION")) return "Vị trí vật phẩm không hợp lệ.";
  if (code === "23505") return "Tên nhân vật đã được sử dụng. Hãy chọn tên khác.";
  if (
    code === "PGRST202"
    || code === "PGRST204"
    || code === "PGRST205"
    || code === "42703"
    || /column .* does not exist/i.test(message)
  ) {
    return "Cơ sở dữ liệu game chưa được cập nhật. Hãy chạy lại toàn bộ supabase/setup.sql trong đúng dự án Supabase.";
  }
  if (message === "Invalid login credentials") return "Email hoặc mật khẩu chưa đúng.";
  if (message.includes("Email not confirmed")) return "Hãy xác nhận email trước khi đăng nhập.";
  return message || "Có lỗi xảy ra. Vui lòng thử lại.";
}

function setAuthMode(mode) {
  const isSignup = mode === "signup";
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.mode === mode));
  });
  document.querySelector("#form-title").textContent = isSignup ? "Tạo tài khoản mới" : "Chào mừng bạn";
  document.querySelector("#form-description").textContent = isSignup
    ? "Đăng ký bằng email và mật khẩu"
    : "Đăng nhập vào tài khoản của bạn";
  document.querySelector("#confirm-field").hidden = !isSignup;
  document.querySelector("#confirm-password").required = isSignup;
  document.querySelector("#password").autocomplete = isSignup ? "new-password" : "current-password";
  document.querySelector("#submit-button").textContent = isSignup ? "Tạo tài khoản" : "Đăng nhập";
  showMessage(authMessage, "");
}

function setGameMessage(text, type = "") {
  showMessage(gameMessage, text, type);
}

function showOnly(view) {
  authView.hidden = view !== authView;
  characterView.hidden = view !== characterView;
  gameView.hidden = view !== gameView;
}

function showDatabaseSetupError(error) {
  showOnly(authView);
  showMessage(authMessage, describeError(error), "error");
}

async function openSession(session) {
  currentSession = session;
  showOnly(authView);
  showMessage(authMessage, "Đang tải nhân vật...", "");

  const { data, error } = await supabase
    .from("characters")
    .select("user_id, character_name, gender, x, y, position_initialized")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (error) {
    showDatabaseSetupError(error);
    return;
  }

  if (!data) {
    showOnly(characterView);
    showMessage(characterMessage, "");
    document.querySelector("#character-name").focus();
    return;
  }

  await enterGame(data);
}

function genderIcon(gender) {
  if (gender === "female") return "👩";
  if (gender === "other") return "🧝";
  return "🧑";
}

function spawnPosition(userId) {
  const hash = Array.from(userId).reduce(
    (value, character) => (Math.imul(value, 31) + character.charCodeAt(0)) >>> 0,
    7,
  );
  return {
    x: 25 + (hash % 51),
    y: 34 + (Math.floor(hash / 51) % 31),
  };
}

function createPlayerMarker() {
  const marker = document.createElement("div");
  marker.className = "player-marker";

  const avatar = document.createElement("span");
  avatar.className = "player-avatar";
  const name = document.createElement("span");
  name.className = "player-name";
  marker.append(avatar, name);
  return marker;
}

async function enterGame(character) {
  currentCharacter = character;
  if (!character.position_initialized) {
    const position = spawnPosition(currentSession.user.id);
    const { error } = await supabase.rpc("save_character_position", {
      p_x: position.x,
      p_y: position.y,
    });
    if (error) {
      showDatabaseSetupError(error);
      return;
    }
    currentCharacter = { ...character, ...position, position_initialized: true };
  }

  showOnly(gameView);
  document.querySelector("#header-character-name").textContent = character.character_name;
  setGameMessage("Đang đồng bộ thế giới...", "");

  const { error: spawnError } = await supabase.rpc("ensure_world_loot");
  if (spawnError) {
    showDatabaseSetupError(spawnError);
    return;
  }

  const { data: definitions, error: definitionsError } = await supabase
    .from("item_definitions")
    .select("code, name, category, icon, max_stack");
  if (definitionsError) {
    showDatabaseSetupError(definitionsError);
    return;
  }
  itemDefinitions = new Map(definitions.map((definition) => [definition.code, definition]));

  connectToWorld();
  await Promise.all([refreshWorldItems(), refreshInventory()]);
  setGameMessage("Tiến độ và vật phẩm được lưu tự động trên tài khoản của bạn.", "success");
}

function connectToWorld() {
  if (gameChannel) {
    void supabase.removeChannel(gameChannel);
  }

  gameChannel = supabase
    .channel("ba-lang-shared-world", {
      config: { presence: { key: currentSession.user.id } },
    })
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "world_items" },
      scheduleWorldRefresh,
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "character_inventory",
        filter: `user_id=eq.${currentSession.user.id}`,
      },
      scheduleInventoryRefresh,
    )
    .on("presence", { event: "sync" }, renderOnlinePlayers)
    .subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        const { error } = await gameChannel.track({
          user_id: currentSession.user.id,
          character_name: currentCharacter.character_name,
          gender: currentCharacter.gender,
          x: currentCharacter.x,
          y: currentCharacter.y,
        });
        if (error) setGameMessage(describeError(error), "error");
        renderOnlinePlayers();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setGameMessage("Không thể kết nối cập nhật trực tuyến. Đang thử kết nối lại...", "error");
      }
    });
}

function scheduleWorldRefresh() {
  clearTimeout(worldRefreshTimer);
  worldRefreshTimer = setTimeout(() => {
    void refreshWorldItems();
  }, 120);
}

function scheduleInventoryRefresh() {
  clearTimeout(inventoryRefreshTimer);
  inventoryRefreshTimer = setTimeout(() => {
    void refreshInventory();
  }, 120);
}

async function refreshWorldItems() {
  const { data, error } = await supabase
    .from("world_items")
    .select("id, item_code, quantity, x, y")
    .is("picked_at", null);

  if (error) {
    setGameMessage(describeError(error), "error");
    return;
  }

  worldItemsElement.replaceChildren();
  data.forEach((worldItem) => {
    const definition = itemDefinitions.get(worldItem.item_code);
    if (!definition) return;

    const button = document.createElement("button");
    button.className = "world-loot";
    button.type = "button";
    button.dataset.worldItemId = worldItem.id;
    button.style.left = `${worldItem.x}%`;
    button.style.top = `${worldItem.y}%`;
    button.title = `${definition.name} × ${worldItem.quantity}`;
    button.setAttribute("aria-label", `Nhặt ${definition.name}, số lượng ${worldItem.quantity}`);
    button.textContent = definition.icon;
    worldItemsElement.append(button);
  });
}

async function refreshInventory() {
  const { data, error } = await supabase
    .from("character_inventory")
    .select("slot, item_code, quantity")
    .eq("user_id", currentSession.user.id)
    .order("slot");

  if (error) {
    setGameMessage(describeError(error), "error");
    return;
  }

  currentInventory = data;
  renderInventory();
}

function renderInventory() {
  const inventoryBySlot = new Map(currentInventory.map((item) => [item.slot, item]));
  inventoryGrid.replaceChildren();
  document.querySelector("#occupied-slots").textContent = String(currentInventory.length);

  for (let slot = 1; slot <= 25; slot += 1) {
    const item = inventoryBySlot.get(slot);
    const definition = item ? itemDefinitions.get(item.item_code) : null;
    const button = document.createElement("button");
    button.className = "inventory-slot";
    button.type = "button";
    button.dataset.slot = String(slot);
    button.disabled = !item;
    button.setAttribute("aria-pressed", String(selectedSlot === slot));
    button.setAttribute(
      "aria-label",
      item && definition ? `Ô ${slot}: ${definition.name}, số lượng ${item.quantity}` : `Ô trống ${slot}`,
    );

    const icon = document.createElement("span");
    icon.className = item ? "slot-icon" : "empty-slot-number";
    icon.textContent = definition ? definition.icon : String(slot);
    button.append(icon);

    if (item && item.quantity > 1) {
      const quantity = document.createElement("span");
      quantity.className = "slot-quantity";
      quantity.textContent = String(item.quantity);
      button.append(quantity);
    }

    inventoryGrid.append(button);
  }

  const selectedItem = inventoryBySlot.get(selectedSlot);
  const selectedDefinition = selectedItem ? itemDefinitions.get(selectedItem.item_code) : null;
  itemDescription.textContent = selectedItem && selectedDefinition
    ? `${selectedDefinition.name} · số lượng ${selectedItem.quantity}`
    : "Chọn vật phẩm để xem chi tiết.";
  dropButton.disabled = !selectedItem;
}

function renderOnlinePlayers() {
  if (!gameChannel) return;
  const presences = gameChannel.presenceState();
  const players = new Map();

  Object.values(presences).flat().forEach((presence) => {
    if (presence.user_id) players.set(presence.user_id, presence);
  });

  players.forEach((presence, userId) => {
    const position = spawnPosition(userId);
    const x = Number.isFinite(Number(presence.x))
      ? Math.max(5, Math.min(95, Number(presence.x)))
      : position.x;
    const y = Number.isFinite(Number(presence.y))
      ? Math.max(8, Math.min(90, Number(presence.y)))
      : position.y;
    let marker = playerMarkers.get(userId);
    if (!marker) {
      marker = createPlayerMarker();
      playerMarkers.set(userId, marker);
      playersLayer.append(marker);
    }
    marker.className = userId === currentSession.user.id ? "player-marker is-self" : "player-marker";
    marker.style.left = `${x}%`;
    marker.style.top = `${y}%`;
    marker.setAttribute("aria-label", presence.character_name || "Người chơi");
    const avatar = marker.querySelector(".player-avatar");
    avatar.textContent = genderIcon(presence.gender);
    const name = marker.querySelector(".player-name");
    name.textContent = presence.character_name || "Người chơi";
  });

  playerMarkers.forEach((marker, userId) => {
    if (!players.has(userId)) {
      marker.remove();
      playerMarkers.delete(userId);
    }
  });

  const onlineList = document.querySelector("#online-list");
  onlineList.replaceChildren();
  players.forEach((presence) => {
    const player = document.createElement("span");
    player.className = "online-player";
    player.textContent = presence.character_name || "Người chơi";
    onlineList.append(player);
  });

  document.querySelector("#online-count").textContent = String(players.size);
  document.querySelector("#online-caption").textContent = `${players.size} nhân vật`;
}

worldItemsElement.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-world-item-id]");
  if (!button || button.disabled) return;

  button.disabled = true;
  const { data, error } = await supabase.rpc("pickup_world_item", {
    p_world_item_id: button.dataset.worldItemId,
  });

  if (error) {
    setGameMessage(describeError(error), "error");
    await refreshWorldItems();
    return;
  }

  const definition = itemDefinitions.get(data.item_code);
  setGameMessage(
    `Đã nhặt ${definition?.name || "vật phẩm"} × ${data.quantity} vào ô ${data.slot}.`,
    "success",
  );
  await Promise.all([refreshInventory(), refreshWorldItems()]);
});

inventoryGrid.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-slot]");
  if (!button || button.disabled) return;
  selectedSlot = Number(button.dataset.slot);
  renderInventory();
});

playArea.addEventListener("click", (event) => {
  if (
    event.target.closest(".world-loot")
    || event.target.closest(".player-marker")
    || event.target.closest(".map-label")
    || event.target.closest(".map-help")
  ) return;
  const bounds = playArea.getBoundingClientRect();
  const position = {
    x: Math.max(3, Math.min(97, Math.round(((event.clientX - bounds.left) / bounds.width) * 100))),
    y: Math.max(7, Math.min(93, Math.round(((event.clientY - bounds.top) / bounds.height) * 100))),
  };
  currentCharacter = { ...currentCharacter, ...position };
  const ownMarker = playerMarkers.get(currentSession.user.id);
  if (ownMarker) {
    ownMarker.style.left = `${position.x}%`;
    ownMarker.style.top = `${position.y}%`;
  }

  clearTimeout(presenceTrackTimer);
  presenceTrackTimer = setTimeout(() => {
    if (!gameChannel || !currentSession || !currentCharacter) return;
    void gameChannel.track({
      user_id: currentSession.user.id,
      character_name: currentCharacter.character_name,
      gender: currentCharacter.gender,
      x: currentCharacter.x,
      y: currentCharacter.y,
    }).then(({ error }) => {
      if (error) setGameMessage(describeError(error), "error");
    }).catch((error) => {
      setGameMessage(describeError(error), "error");
    });
  }, 80);

  clearTimeout(positionSaveTimer);
  const savedPosition = { ...position };
  positionSaveTimer = setTimeout(() => {
    positionSaveQueue = positionSaveQueue.then(async () => {
      if (
        !currentSession
        || !currentCharacter
        || savedPosition.x !== currentCharacter.x
        || savedPosition.y !== currentCharacter.y
      ) return;

      const { error } = await supabase.rpc("save_character_position", {
        p_x: savedPosition.x,
        p_y: savedPosition.y,
      });
      if (error) setGameMessage(describeError(error), "error");
    }).catch((error) => {
      setGameMessage(describeError(error), "error");
    });
  }, 250);
  setGameMessage("Đã di chuyển. Vị trí được lưu tự động.", "success");
});

dropButton.addEventListener("click", async () => {
  if (selectedSlot === null) return;
  dropButton.disabled = true;

  const { error } = await supabase.rpc("drop_inventory_item", {
    p_slot: selectedSlot,
    p_x: currentCharacter.x,
    p_y: currentCharacter.y,
  });

  if (error) {
    setGameMessage(describeError(error), "error");
    dropButton.disabled = false;
    return;
  }

  selectedSlot = null;
  setGameMessage("Đã quăng vật phẩm ra bản đồ. Mọi người đều có thể nhặt.", "success");
  await Promise.all([refreshInventory(), refreshWorldItems()]);
});

document.querySelector("#character-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  characterSubmit.disabled = true;
  characterSubmit.textContent = "Đang tạo nhân vật...";
  showMessage(characterMessage, "");

  const character = {
    user_id: currentSession.user.id,
    character_name: document.querySelector("#character-name").value.trim(),
    gender: document.querySelector("#character-gender").value,
  };

  const { data, error } = await supabase
    .from("characters")
    .insert(character)
    .select("user_id, character_name, gender, x, y, position_initialized")
    .single();

  if (error) {
    showMessage(characterMessage, describeError(error), "error");
  } else {
    await enterGame(data);
  }

  characterSubmit.disabled = false;
  characterSubmit.textContent = "Vào thế giới";
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showMessage(authMessage, "");

  const mode = document.querySelector("#signup-tab").getAttribute("aria-selected") === "true"
    ? "signup"
    : "login";
  const email = authForm.elements.email.value.trim();
  const password = authForm.elements.password.value;
  const confirmPassword = document.querySelector("#confirm-password").value;
  const submitButton = document.querySelector("#submit-button");

  if (mode === "signup" && password !== confirmPassword) {
    showMessage(authMessage, "Mật khẩu nhập lại chưa khớp.", "error");
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = mode === "signup" ? "Đang tạo tài khoản..." : "Đang đăng nhập...";

  try {
    if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;

      if (data.session) {
        await openSession(data.session);
      } else {
        showMessage(authMessage, "Đăng ký thành công! Hãy xác nhận email rồi đăng nhập để tạo nhân vật.", "success");
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await openSession(data.session);
    }
  } catch (error) {
    showMessage(authMessage, describeError(error), "error");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = mode === "signup" ? "Tạo tài khoản" : "Đăng nhập";
  }
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => setAuthMode(tab.dataset.mode));
});

document.querySelector(".password-toggle").addEventListener("click", () => {
  const password = document.querySelector("#password");
  const confirmPassword = document.querySelector("#confirm-password");
  const toggle = document.querySelector(".password-toggle");
  const shouldShow = password.type === "password";
  password.type = shouldShow ? "text" : "password";
  confirmPassword.type = shouldShow ? "text" : "password";
  toggle.textContent = shouldShow ? "Ẩn" : "Hiện";
  toggle.setAttribute("aria-label", shouldShow ? "Ẩn mật khẩu" : "Hiện mật khẩu");
  toggle.setAttribute("aria-pressed", String(shouldShow));
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) setGameMessage(describeError(error), "error");
});

supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") {
    if (gameChannel) void supabase.removeChannel(gameChannel);
    gameChannel = null;
    clearTimeout(positionSaveTimer);
    clearTimeout(presenceTrackTimer);
    playerMarkers.clear();
    playersLayer.replaceChildren();
    currentSession = null;
    currentCharacter = null;
    currentInventory = [];
    itemDefinitions = new Map();
    selectedSlot = null;
    showOnly(authView);
  }
});

const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
if (sessionError) {
  showMessage(authMessage, describeError(sessionError), "error");
} else if (sessionData.session) {
  await openSession(sessionData.session);
}
