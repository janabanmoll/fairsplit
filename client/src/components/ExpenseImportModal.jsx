import { useRef, useState } from 'react';
import { AlertCircle, Check, FileSpreadsheet, Upload } from 'lucide-react';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { money } from '../lib/format.js';
import { expenseImportSignature, parseGroupCsv } from '../../../shared/groupCsvImport.js';
import { useToast } from '../context/ToastContext.jsx';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 50;

export default function ExpenseImportModal({ group, members, expenses, onClose, onImported }) {
  const toast = useToast();
  const importSession = useRef(null);
  if (!importSession.current) {
    importSession.current = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
  const [filename, setFilename] = useState('');
  const [rows, setRows] = useState([]);
  const [skippedSettlements, setSkippedSettlements] = useState(0);
  const [fileBusy, setFileBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [selectionWarning, setSelectionWarning] = useState('');

  const selectedCount = rows.filter((row) => row.selected && !row.error && !row.imported).length;

  async function selectFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError('');
    setRows([]);
    setSkippedSettlements(0);
    setSelectionWarning('');
    setFilename(file.name);
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Choose a .csv file exported from a FairSplit group.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('CSV files must be 5 MB or smaller.');
      return;
    }

    setFileBusy(true);
    try {
      const parsed = parseGroupCsv(await file.text(), { group, members });
      const existing = new Set(expenses.map(expenseImportSignature));
      const seen = new Set();
      let selected = 0;
      let exceededBatchLimit = false;
      const preparedRows = parsed.rows.map((row) => {
        if (row.error) return { ...row, duplicate: false, selected: false, imported: false };
        const signature = expenseImportSignature(row);
        const duplicate = existing.has(signature) || seen.has(signature);
        seen.add(signature);
        const selectedByDefault = !duplicate && selected < MAX_IMPORT_ROWS;
        if (selectedByDefault) selected += 1;
        else if (!duplicate && selected >= MAX_IMPORT_ROWS) exceededBatchLimit = true;
        return { ...row, signature, duplicate, selected: selectedByDefault, imported: false };
      });
      setRows(preparedRows);
      setSkippedSettlements(parsed.skippedSettlements);
      if (exceededBatchLimit) {
        setSelectionWarning(`Only ${MAX_IMPORT_ROWS} expenses can be imported at once. Import this batch, then select the same file again for the remaining rows.`);
      }
      if (!preparedRows.length && !parsed.skippedSettlements) setError('This CSV does not contain any expense rows.');
    } catch (parseError) {
      setError(parseError.message);
    } finally {
      setFileBusy(false);
    }
  }

  function toggleRow(rowNumber, checked) {
    setRows((current) => {
      const currentSelected = current.filter((row) => row.selected && !row.error && !row.imported).length;
      if (checked && currentSelected >= MAX_IMPORT_ROWS) {
        setSelectionWarning(`You can select up to ${MAX_IMPORT_ROWS} expenses per import.`);
        return current;
      }
      return current.map((row) => row.rowNumber === rowNumber ? { ...row, selected: checked } : row);
    });
  }

  async function importSelected() {
    const selectedRows = rows.filter((row) => row.selected && !row.error && !row.imported);
    if (!selectedRows.length || busy) return;

    setBusy(true);
    setError('');
    let imported = 0;
    let queued = 0;
    let failedRow = null;
    let failure = '';
    for (let index = 0; index < selectedRows.length; index += 1) {
      const row = selectedRows[index];
      setProgress(`Importing ${index + 1} of ${selectedRows.length}…`);
      const body = {
        title: row.title,
        amount: row.amount,
        category: row.category,
        expense_date: row.date,
        note: row.note,
        payer_id: row.payer_id,
        split_mode: row.items ? 'items' : 'amounts',
        tax_amount: row.tax_amount,
        tip_amount: row.tip_amount,
        ...(row.items
          ? { items: row.items }
          : { splits: row.splits }),
      };
      try {
        const result = await api(`/groups/${group.id}/expenses`, {
          method: 'POST',
          idempotencyKey: `csv-${group.id}-${importSession.current}-${row.rowNumber}`,
          body,
        });
        if (result.queued) queued += 1;
        else imported += 1;
        setRows((current) => current.map((item) => item.rowNumber === row.rowNumber
          ? { ...item, selected: false, imported: true, queued: Boolean(result.queued) }
          : item));
      } catch (importError) {
        failedRow = row.rowNumber;
        failure = importError.message;
        break;
      }
    }

    if (imported || queued) await onImported();
    setBusy(false);
    setProgress('');
    if (failedRow !== null) {
      setError(`Imported ${imported}${queued ? ` and queued ${queued}` : ''}. Stopped at CSV row ${failedRow}: ${failure}`);
    } else {
      toast(queued ? `${imported} imported and ${queued} queued for sync` : `${imported} expenses imported`);
      onClose();
    }
  }

  return (
    <Modal
      title="Import expenses from CSV"
      subtitle={`Choose a FairSplit group export in ${group.currency}. Review the rows before importing; possible duplicates are unchecked by default.`}
      onClose={onClose}
      width={980}
    >
      <div className="csv-import">
        <div className="csv-import__intro">
          <label className="button button--ghost">
            <FileSpreadsheet size={16} /> {fileBusy ? 'Reading CSV…' : filename || 'Choose CSV file'}
            <input type="file" accept=".csv,text/csv" onChange={selectFile} disabled={fileBusy || busy} hidden />
          </label>
          <span className="muted">FairSplit group exports · up to 5 MB · 50 expenses per batch</span>
        </div>

        {skippedSettlements > 0 && (
          <p className="hint">Skipped {skippedSettlements} settlement row{skippedSettlements === 1 ? '' : 's'}. Import records expenses only; use Settle up to record payments.</p>
        )}
        {selectionWarning && <p className="hint">{selectionWarning}</p>}

        {rows.length > 0 && (
          <>
            <div className="csv-import__summary">
              <span>{selectedCount} selected</span>
              <span>{rows.filter((row) => row.duplicate).length} possible duplicates</span>
              <span>{rows.filter((row) => row.error).length} invalid rows</span>
            </div>
            <div className="csv-import__table-wrap">
              <table className="csv-import__table">
                <thead>
                  <tr><th>Import</th><th>Row</th><th>Date</th><th>Expense</th><th>Paid by</th><th>Total</th><th>Split</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.rowNumber} className={row.error ? 'csv-import__row--invalid' : row.duplicate ? 'csv-import__row--duplicate' : ''}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Import CSV row ${row.rowNumber}`}
                          checked={row.selected}
                          onChange={(event) => toggleRow(row.rowNumber, event.target.checked)}
                          disabled={busy || fileBusy || Boolean(row.error) || row.imported || (!row.selected && selectedCount >= MAX_IMPORT_ROWS)}
                        />
                      </td>
                      <td>{row.rowNumber}</td>
                      <td>{row.date || '—'}</td>
                      <td className="csv-import__expense">{row.title || '—'}{row.note && <small>{row.note}</small>}</td>
                      <td>{row.payer_name || '—'}</td>
                      <td>{Number.isSafeInteger(row.amount) ? money(row.amount, { currency: group.currency }) : '—'}</td>
                      <td>{row.splits?.length || '—'} members{row.items ? ' · itemized' : ''}</td>
                      <td>
                        {row.error ? <span className="csv-import__status csv-import__status--invalid"><AlertCircle size={13} /> {row.error}</span>
                          : row.imported ? <span className="csv-import__status csv-import__status--ready"><Check size={13} /> {row.queued ? 'Queued' : 'Imported'}</span>
                            : row.duplicate ? <span className="csv-import__status csv-import__status--duplicate">Possible duplicate</span>
                              : <span className="csv-import__status csv-import__status--ready">Ready</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {progress && <p className="hint">{progress}</p>}
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="button button--ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="button button--primary" onClick={importSelected} disabled={busy || fileBusy || selectedCount === 0}>
            <Upload size={16} /> {busy ? 'Importing…' : `Import ${selectedCount} expense${selectedCount === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
