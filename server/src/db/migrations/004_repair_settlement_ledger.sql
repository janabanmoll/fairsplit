-- Databases migrated with the first version of 003 backfilled settlements
-- using the opposite sign convention. Repair only those legacy rows: live
-- ledger entries always have created_by set, backfilled rows do not.
UPDATE ledger_entries
SET direction = CASE direction WHEN 'credit' THEN 'debit' ELSE 'credit' END,
    description = (
      SELECT a.name || ' paid ' || b.name
      FROM settlements s
      JOIN members a ON a.id = s.from_id
      JOIN members b ON b.id = s.to_id
      WHERE s.id = ledger_entries.settlement_id
    )
WHERE created_by IS NULL
  AND settlement_id IS NOT NULL
  AND reverses_entry_id IS NULL
  AND entry_type IN ('settlement_paid', 'settlement_received');

-- Mirrored reversals of the repaired rows must be flipped too.
UPDATE ledger_entries
SET direction = CASE direction WHEN 'credit' THEN 'debit' ELSE 'credit' END
WHERE reverses_entry_id IN (
  SELECT id
  FROM ledger_entries
  WHERE created_by IS NULL
    AND settlement_id IS NOT NULL
    AND reverses_entry_id IS NULL
    AND entry_type IN ('settlement_paid', 'settlement_received')
);
