-- Explicit same-day reservation type. Keep enum addition separate from its use
-- so every supported migration runner commits the value before the next file.
alter type public.reservation_type add value 'day_use';
