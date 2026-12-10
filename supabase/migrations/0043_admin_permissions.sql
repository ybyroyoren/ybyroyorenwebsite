-- Per-person permissions for the admin app.
-- role: 'owner' = everything; anything else = staff, who get exactly the permissions listed here.
-- Permission keys: calendar (calendar + private events), meals (open meals), shop_orders (shop orders),
-- shop_admin (shop management incl. coupons and pickup closing), content (site content).
alter table admin_profiles add column if not exists permissions text[] not null default '{}';

alter table admin_profiles drop constraint if exists admin_profiles_role_check;
alter table admin_profiles add constraint admin_profiles_role_check
  check (role in ('owner', 'staff', 'kitchen', 'sales'));

-- Keep what the old roles could do (the old kitchen/sales roles stay valid and are treated as staff).
update admin_profiles set permissions = array['calendar', 'meals', 'shop_orders'] where role = 'kitchen' and permissions = '{}';
update admin_profiles set permissions = array['calendar', 'meals'] where role = 'sales' and permissions = '{}';
