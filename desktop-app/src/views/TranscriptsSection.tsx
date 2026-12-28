import { useState } from 'react';
import type { CallRequest, CallResponse } from '@ai-sdlc/control-contract';
import { Button, Card, Dialog, ErrorState, KeyValueList, TextField } from '../design/index.js';
import { Frame, SESSIONS_POLL_MS, useRead } from './ControlViews.js';
import type { ViewProps } from './use-view.js';
import styles from './TranscriptsSection.module.css';

type Status = CallResponse<'transcripts.read'>;
type Change = CallRequest<'transcripts.set'>;

const GB = 1024 ** 3;
const MB = 1024 ** 2;

const size = (bytes: number): string =>
  bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${(bytes / MB).toFixed(1)} MB`;

const orNot = <T,>(v: T | null, show: (v: T) => string): string =>
  v === null ? 'not measured yet' : show(v);

/** The days kept, the limit and what the transcripts use; the limit deletes nothing. */
function figures(s: Status) {
  const days = s.days === null ? 'not readable' : `${s.days}${s.daysIsDefault ? ' (default)' : ''}`;
  return [
    { key: 'days', label: 'Days kept', value: days },
    { key: 'size', label: 'Size', value: orNot(s.bytes, size) },
    {
      key: 'oldest',
      label: 'Oldest transcript',
      value: s.measuredAt === null ? 'not measured yet' : (s.oldestAt?.slice(0, 10) ?? 'none'),
    },
    {
      key: 'growth',
      label: 'Growth per day (last 7 days)',
      value: orNot(s.growthBytesPerDay, size),
    },
    {
      key: 'expected',
      label: 'Expected size at the full period',
      value: orNot(s.expectedBytes, size),
    },
    { key: 'limit', label: 'Size limit', value: `${s.limitGb} GB` },
  ];
}

/** A whole number in the range, or null; the service checks again. */
function whole(text: string, min: number, max: number): number | null {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function Settings({
  status,
  save,
}: {
  status: Status;
  save: (change: Change) => Promise<boolean>;
}) {
  // Null while untouched, so a value changed elsewhere shows.
  const [days, setDays] = useState<string | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);

  async function submit() {
    setInvalid(null);
    const change: Change = {};
    if (days !== null) {
      const n = whole(days, 7, 365);
      if (n === null) return setInvalid('Days kept is a whole number from 7 to 365.');
      change.cleanupPeriodDays = n;
    }
    if (limit !== null) {
      const n = whole(limit, 1, 100_000);
      if (n === null) return setInvalid('The limit is a whole number of GB, 1 or more.');
      change.limitGb = n;
    }
    if (Object.keys(change).length === 0) return;
    if (await save(change)) {
      setDays(null);
      setLimit(null);
    }
  }

  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className={styles.field}>
        Days to keep
        <TextField
          inputMode="numeric"
          value={days ?? (status.days === null ? '' : String(status.days))}
          onChange={(e) => setDays(e.target.value)}
        />
      </label>
      <label className={styles.field}>
        Size limit in GB
        <TextField
          inputMode="numeric"
          value={limit ?? String(status.limitGb)}
          onChange={(e) => setLimit(e.target.value)}
        />
      </label>
      <Button type="submit">Save</Button>
      {invalid && <ErrorState role="alert">{invalid}</ErrorState>}
    </form>
  );
}

/**
 * The transcripts of this machine (AISDLC-1815). A lower number of days is saved only after the
 * person accepts what the service says it deletes.
 */
export function TranscriptsSection({ api, project }: ViewProps) {
  const state = useRead(
    api,
    project,
    () => api.call('transcripts.read', {}, project),
    ['board'],
    // The settings file is not watched and no event reports a new measurement.
    SESSIONS_POLL_MS,
  );
  const [refused, setRefused] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ change: Change; files: number; bytes: number } | null>(null);

  async function save(change: Change): Promise<boolean> {
    setRefused(null);
    try {
      const r = await api.call('transcripts.set', change, project);
      if (!r.ok) {
        if ('confirm' in r) setAsk({ change, ...r.confirm });
        else setRefused(r.reason);
        return false;
      }
    } catch (e) {
      setRefused(e instanceof Error ? e.message : String(e));
      return false;
    }
    state.reload();
    return true;
  }

  return (
    <Card aria-label="Transcripts">
      <h3>Transcripts</h3>
      <p>
        These apply to every Claude Code project on this machine. Claude Code deletes transcripts
        older than the days kept; the size limit only warns and deletes nothing.
      </p>
      {refused && <ErrorState role="alert">{refused}</ErrorState>}
      <Frame
        title="transcripts"
        state={state}
        isEmpty={() => false}
        emptyText="There are no transcripts."
      >
        {(status) => (
          <>
            {status.settingsError && <ErrorState>{status.settingsError}</ErrorState>}
            <KeyValueList aria-label="Transcript figures" items={figures(status)} />
            <Settings status={status} save={save} />
          </>
        )}
      </Frame>
      {ask && (
        <Dialog
          open
          onOpenChange={(open) => !open && setAsk(null)}
          title={`Keep transcripts for ${ask.change.cleanupPeriodDays} days?`}
          description={`Claude Code will delete ${ask.files} files (${size(ask.bytes)}) that are ${ask.change.cleanupPeriodDays} days old or older.`}
          actions={
            <>
              <Button onClick={() => setAsk(null)}>Cancel</Button>
              <Button
                onClick={() => {
                  const change = { ...ask.change, confirmLower: true };
                  setAsk(null);
                  // The fields still hold what was typed; the next read shows what was saved.
                  void save(change);
                }}
              >
                Delete and keep {ask.change.cleanupPeriodDays} days
              </Button>
            </>
          }
        />
      )}
    </Card>
  );
}
