ALTER TABLE groups
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'
  CHECK (length(currency) = 3 AND currency = upper(currency));
