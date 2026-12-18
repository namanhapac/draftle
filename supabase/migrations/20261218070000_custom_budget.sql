-- Custom budgets on the new game screen: allow up to 10,000M (prices are
-- moving to real market values, so budgets get much larger).
alter table public.games drop constraint if exists games_budget_m_check;
alter table public.games add constraint games_budget_m_check check (budget_m between 50 and 10000);
