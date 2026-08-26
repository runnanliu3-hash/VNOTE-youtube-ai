create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  name text,
  avatar_url text,
  plan text not null default 'free',
  monthly_summary_limit integer not null default 20,
  monthly_ask_limit integer not null default 30,
  summary_used integer not null default 0,
  ask_used integer not null default 0,
  billing_cycle_start timestamptz not null default now(),
  subscription_status text not null default 'inactive',
  subscription_provider text,
  subscription_customer_id text,
  subscription_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

alter table public.profiles
  alter column monthly_summary_limit set default 20,
  alter column monthly_ask_limit set default 30;

update public.profiles
set
  monthly_summary_limit = 20,
  updated_at = now()
where plan = 'free'
  and monthly_summary_limit = 10;

update public.profiles
set
  monthly_summary_limit = 200,
  monthly_ask_limit = 300,
  updated_at = now()
where plan = 'pro'
  and (monthly_summary_limit is null or monthly_summary_limit = 0 or monthly_ask_limit is null or monthly_ask_limit = 0 or monthly_ask_limit = 500);

drop policy if exists "Profiles are viewable by owner" on public.profiles;
create policy "Profiles are viewable by owner"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Profiles are updateable by owner" on public.profiles;

create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  request_type text not null check (request_type in ('summary', 'ask')),
  model text,
  input_tokens integer,
  output_tokens integer,
  total_tokens integer,
  transcript_source text,
  transcript_requested boolean not null default false,
  transcript_success boolean,
  video_id text,
  success boolean not null default true,
  estimated_ai_cost numeric(12, 6),
  transcript_cost numeric(12, 6),
  estimated_total_cost numeric(12, 6),
  created_at timestamptz not null default now()
);

alter table public.ai_usage_events enable row level security;

drop policy if exists "AI usage events are backend only" on public.ai_usage_events;
