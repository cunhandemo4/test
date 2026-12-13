begin;

create table if not exists public.characters (
  user_id uuid primary key references auth.users (id) on delete cascade,
  character_name text not null check (char_length(character_name) between 2 and 20),
  gender text not null check (gender in ('male', 'female', 'other')),
  x smallint not null default 50 check (x between 3 and 97),
  y smallint not null default 50 check (y between 7 and 93),
  position_initialized boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.characters
  add column if not exists x smallint not null default 50 check (x between 3 and 97);
alter table public.characters
  add column if not exists y smallint not null default 50 check (y between 7 and 93);
alter table public.characters
  add column if not exists position_initialized boolean not null default false;

create unique index if not exists characters_character_name_lower_uidx
  on public.characters (lower(character_name));

create table if not exists public.item_definitions (
  code text primary key,
  name text not null,
  category text not null check (category in ('currency', 'weapon', 'armor', 'consumable')),
  icon text not null,
  max_stack integer not null check (max_stack between 1 and 999)
);

insert into public.item_definitions (code, name, category, icon, max_stack)
values
  ('gold_bar', 'Thỏi vàng', 'currency', '🪙', 999),
  ('wooden_sword', 'Kiếm gỗ', 'weapon', '🗡️', 1),
  ('iron_sword', 'Kiếm sắt', 'weapon', '⚔️', 1),
  ('hunter_bow', 'Cung thợ săn', 'weapon', '🏹', 1),
  ('leather_armor', 'Áo da', 'armor', '🥋', 1),
  ('iron_armor', 'Giáp sắt', 'armor', '🛡️', 1),
  ('health_potion', 'Bình máu', 'consumable', '🧪', 20)
on conflict (code) do update
set name = excluded.name,
    category = excluded.category,
    icon = excluded.icon,
    max_stack = excluded.max_stack;

create table if not exists public.character_inventory (
  user_id uuid not null references auth.users (id) on delete cascade,
  slot smallint not null check (slot between 1 and 25),
  item_code text not null references public.item_definitions (code),
  quantity integer not null check (quantity > 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, slot)
);

create table if not exists public.world_items (
  id uuid primary key default gen_random_uuid(),
  item_code text not null references public.item_definitions (code),
  quantity integer not null check (quantity > 0),
  x smallint not null check (x between 3 and 97),
  y smallint not null check (y between 7 and 93),
  dropped_by uuid references auth.users (id) on delete set null,
  picked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  picked_at timestamptz
);

create index if not exists world_items_available_idx
  on public.world_items (created_at)
  where picked_at is null;

alter table public.characters enable row level security;
alter table public.item_definitions enable row level security;
alter table public.character_inventory enable row level security;
alter table public.world_items enable row level security;

drop policy if exists characters_select_own on public.characters;
create policy characters_select_own
  on public.characters for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists characters_insert_own on public.characters;
create policy characters_insert_own
  on public.characters for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists characters_update_own on public.characters;
create policy characters_update_own
  on public.characters for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists item_definitions_read_authenticated on public.item_definitions;
create policy item_definitions_read_authenticated
  on public.item_definitions for select to authenticated
  using (true);

drop policy if exists inventory_select_own on public.character_inventory;
create policy inventory_select_own
  on public.character_inventory for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists world_items_read_authenticated on public.world_items;
create policy world_items_read_authenticated
  on public.world_items for select to authenticated
  using (true);

grant select, insert, update on public.characters to authenticated;
grant select on public.item_definitions to authenticated;
grant select on public.character_inventory, public.world_items to authenticated;
revoke insert, update, delete on public.character_inventory, public.world_items
  from anon, authenticated;

create or replace function public.ensure_world_loot()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_target record;
  v_current integer;
  v_item_code text;
  v_quantity integer;
begin
  if auth.uid() is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(6901201, 1);

  for v_target in
    select * from (values
      ('currency', 18),
      ('weapon', 8),
      ('armor', 8),
      ('consumable', 8)
    ) as targets(category, target_count)
  loop
    select count(*)::integer
    into v_current
    from public.world_items as world
    join public.item_definitions as definition on definition.code = world.item_code
    where world.picked_at is null
      and world.dropped_by is null
      and definition.category = v_target.category;

    while v_current < v_target.target_count loop
      select code
      into v_item_code
      from public.item_definitions
      where category = v_target.category
      order by random()
      limit 1;

      if v_item_code is null then
        raise exception 'NO_ITEMS_FOR_CATEGORY: %', v_target.category;
      end if;

      v_quantity := case
        when v_target.category = 'currency' then floor(random() * 4 + 1)::integer
        when v_target.category = 'consumable' then floor(random() * 3 + 1)::integer
        else 1
      end;

      insert into public.world_items (item_code, quantity, x, y)
      values (
        v_item_code,
        v_quantity,
        floor(random() * 95 + 3)::smallint,
        floor(random() * 87 + 7)::smallint
      );
      v_current := v_current + 1;
    end loop;
  end loop;
end;
$$;

create or replace function public.pickup_world_item(p_world_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_world_item public.world_items%rowtype;
  v_max_stack integer;
  v_existing_quantity integer;
  v_slot smallint;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;

  perform 1
  from public.characters
  where user_id = v_user_id
  for update;
  if not found then
    raise exception 'CHARACTER_REQUIRED';
  end if;

  select *
  into v_world_item
  from public.world_items
  where id = p_world_item_id
  for update;

  if not found or v_world_item.picked_at is not null then
    raise exception 'ITEM_UNAVAILABLE';
  end if;

  select max_stack
  into v_max_stack
  from public.item_definitions
  where code = v_world_item.item_code;

  if v_max_stack > 1 then
    select slot, quantity
    into v_slot, v_existing_quantity
    from public.character_inventory
    where user_id = v_user_id
      and item_code = v_world_item.item_code
      and quantity + v_world_item.quantity <= v_max_stack
    order by slot
    limit 1
    for update;
  end if;

  if v_slot is not null then
    update public.character_inventory
    set quantity = v_existing_quantity + v_world_item.quantity,
        updated_at = now()
    where user_id = v_user_id and slot = v_slot;
  else
    select available_slots.slot
    into v_slot
    from generate_series(1, 25) as available_slots(slot)
    where not exists (
      select 1
      from public.character_inventory as inventory
      where inventory.user_id = v_user_id
        and inventory.slot = available_slots.slot
    )
    order by available_slots.slot
    limit 1;

    if v_slot is null then
      raise exception 'INVENTORY_FULL';
    end if;

    insert into public.character_inventory (user_id, slot, item_code, quantity)
    values (v_user_id, v_slot, v_world_item.item_code, v_world_item.quantity);
  end if;

  update public.world_items
  set picked_by = v_user_id,
      picked_at = now()
  where id = v_world_item.id;

  perform public.ensure_world_loot();

  return jsonb_build_object(
    'item_code', v_world_item.item_code,
    'quantity', v_world_item.quantity,
    'slot', v_slot
  );
end;
$$;

create or replace function public.drop_inventory_item(
  p_slot smallint,
  p_x smallint,
  p_y smallint
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_inventory public.character_inventory%rowtype;
  v_world_item_id uuid;
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_slot < 1 or p_slot > 25 then
    raise exception 'INVALID_SLOT';
  end if;
  if p_x < 3 or p_x > 97 or p_y < 7 or p_y > 93 then
    raise exception 'INVALID_POSITION';
  end if;

  perform 1
  from public.characters
  where user_id = v_user_id
  for update;
  if not found then
    raise exception 'CHARACTER_REQUIRED';
  end if;

  select *
  into v_inventory
  from public.character_inventory
  where user_id = v_user_id and slot = p_slot
  for update;
  if not found then
    raise exception 'EMPTY_SLOT';
  end if;

  delete from public.character_inventory
  where user_id = v_user_id and slot = p_slot;

  insert into public.world_items (item_code, quantity, x, y, dropped_by)
  values (v_inventory.item_code, v_inventory.quantity, p_x, p_y, v_user_id)
  returning id into v_world_item_id;

  return v_world_item_id;
end;
$$;

create or replace function public.save_character_position(
  p_x smallint,
  p_y smallint
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'AUTH_REQUIRED';
  end if;
  if p_x < 3 or p_x > 97 or p_y < 7 or p_y > 93 then
    raise exception 'INVALID_POSITION';
  end if;

  update public.characters
  set x = p_x,
      y = p_y,
      position_initialized = true,
      updated_at = now()
  where user_id = v_user_id;

  if not found then
    raise exception 'CHARACTER_REQUIRED';
  end if;
end;
$$;

revoke all on function public.ensure_world_loot() from public, anon;
revoke all on function public.pickup_world_item(uuid) from public, anon;
revoke all on function public.drop_inventory_item(smallint, smallint, smallint) from public, anon;
revoke all on function public.save_character_position(smallint, smallint) from public, anon;
grant execute on function public.ensure_world_loot() to authenticated;
grant execute on function public.pickup_world_item(uuid) to authenticated;
grant execute on function public.drop_inventory_item(smallint, smallint, smallint) to authenticated;
grant execute on function public.save_character_position(smallint, smallint) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Supabase Realtime publication is missing';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'world_items'
  ) then
    execute 'alter publication supabase_realtime add table public.world_items';
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'character_inventory'
  ) then
    execute 'alter publication supabase_realtime add table public.character_inventory';
  end if;
end;
$$;

commit;
