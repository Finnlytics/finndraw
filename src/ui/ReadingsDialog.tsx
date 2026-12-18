import { useEffect, useMemo, useState } from 'react';
import { CircleExclamationPoint, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { findElement } from '@/model/geometry';
import { type ParsedReadings, matchLogger, parseReadings } from '@/model/readings';
import { type ReadingsInput, maxOf, minOf } from '@/model/results';
import { formatInZone, localZone, zoneChoices, zoneLabel } from '@/model/timezones';
import { useEditor } from './useEditor';

const SKIP = '_skip';

interface FileState {
  file: File;
  text: string;
  /** How to read dates that could be either way round, when it's been settled for this file. */
  dayFirst?: boolean;
  /** Dates whose order was taken from another file. */
  settled?: boolean;
  parsed: ParsedReadings | null;
  error?: string;
}

const ZONES = zoneChoices();
const deg = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString('en-GB')} °C`;

/** Match logger files (or their columns) to a study's loggers, then put the readings on the study. */
export function ReadingsDialog() {
  const ed = useEditor();
  const job = ed.readingsImport;
  const study = findElement(ed.layout, job?.studyId, 'mapping_study');
  const [loaded, setLoaded] = useState<FileState[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  // The zone the loggers were set to, for files that don't say theirs: the site's, the study's, or this browser's.
  const [zone, setZone] = useState(() => localZone());
  const files = useMemo(() => loaded.map((f) => (f.parsed ? { ...f, parsed: parseReadings(f.text, f.file.name, { dayFirst: f.dayFirst, timeZone: zone }) } : f)), [loaded, zone]);

  useEffect(() => {
    if (!job) return;
    setZone(ed.layout.site.timeZone ?? findElement(ed.layout, job.studyId, 'mapping_study')?.results?.timeZone ?? localZone());
    let gone = false;
    Promise.all(job.files.map(async (file) => {
      try {
        const text = await file.text();
        return { file, text, parsed: parseReadings(text, file.name) } as FileState;
      } catch (e) {
        return { file, text: '', parsed: null, error: (e as Error).message } as FileState;
      }
    })).then((list) => {
      if (gone) return;
      // Files for one study come from the same software: a file whose dates show their order
      // settles it for the ones that don't.
      const known = list.find((f) => f.parsed && f.parsed.dayFirst !== null && !f.parsed.datesAmbiguous)?.parsed?.dayFirst;
      setLoaded(known === undefined || known === null ? list : list.map((f) => (f.parsed?.datesAmbiguous ? { ...f, dayFirst: known, settled: true } : f)));
      setChoice({});
    });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  const loggers = useMemo(() => study?.loggers ?? [], [study]);
  const rows = files.flatMap((f, fi) => (f.parsed?.columns ?? []).map((col, ci) => {
    const key = `${fi}:${ci}`;
    const auto = matchLogger(loggers, col.label, f.file.name.replace(/\.[a-z0-9]+$/i, ''), col.serial);
    return { key, f, fi, col, logger: choice[key] ?? auto ?? SKIP };
  }));
  const chosen = rows.filter((r) => r.logger !== SKIP);
  const twice = new Set(chosen.map((r) => r.logger).filter((id, i, all) => all.indexOf(id) !== i));
  const unread = files.filter((f) => !f.parsed?.columns.length);

  const ambiguous = files.filter((f) => f.parsed?.datesAmbiguous && !f.settled);
  const setDayFirst = (dayFirst: boolean) => setLoaded((list) => list.map((f) => (f.parsed?.datesAmbiguous && !f.settled ? { ...f, dayFirst } : f)));
  const when = (ms: number) => formatInZone(ms, zone);
  // Whether any file needs the zone chosen (until the files are read, assume so).
  const chosenZone = !files.some((f) => f.parsed?.columns.length) || files.some((f) => f.parsed?.columns.length && f.parsed.zoneFrom === 'chosen');
  const missing = files.filter((f) => f.parsed?.missingHour);
  const repeated = files.filter((f) => f.parsed?.repeatedHour);

  const commit = () => {
    if (!study) return;
    const items: ReadingsInput[] = chosen.map((r) => ({
      loggerId: r.logger, source: r.f.file.name + (r.f.parsed!.columns.length > 1 ? ` (${r.col.label})` : ''), serial: r.col.serial,
      timeZone: r.f.parsed!.timeZone, zoneFromFile: r.f.parsed!.zoneFrom !== 'chosen', times: r.col.times, c: r.col.c,
    }));
    ed.importReadings(study.id, items, zone);
  };

  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o) ed.closeReadingsImport(); }}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import logger readings{study ? ` for ${study.name}` : ''}</DialogTitle>
          <DialogDescription>
            Check which logger each file (or column) is for. FinnDraw matches them by the logger's label in the file name or column heading, such as L03-2. The readings are read here in your browser and kept in your layout file; nothing is sent anywhere.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs">
          <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            {chosenZone
              ? 'The loggers\' clocks were set to this zone (the files don\'t say). Times are shown in it, and a file written in local time across a clock change is read in order.'
              : 'Every file says its zone. Times are shown in this zone.'}
          </span>
          <Select value={zone} onValueChange={setZone}>
            <SelectTrigger className="h-7 w-60 px-2 text-xs" aria-label="Time zone"><SelectValue /></SelectTrigger>
            <SelectContent>
              {ZONES.map((z) => <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {missing.map((f) => (
          <p key={`m${f.file.name}`} className="flex items-start gap-1.5 rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">
            <CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {f.parsed!.missingHour} {f.parsed!.missingHour === 1 ? 'time' : 'times'} in {f.file.name} fall in the hour {zoneLabel(f.parsed!.timeZone)} skips when the clocks go forward, so its logger was probably set to a zone without clock changes. Choose that zone (UTC+00:00 is UTC) if so.
          </p>
        ))}
        {repeated.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {repeated.length === 1 ? repeated[0].file.name : `${repeated.length} files`} {repeated.length === 1 ? 'runs' : 'run'} through the hour that comes twice when the clocks go back; those readings are placed in the order the file has them.
          </p>
        )}
        {ambiguous.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/50 bg-warning/10 p-2 text-xs">
            <span className="min-w-0 flex-1">
              The dates in {ambiguous.length === 1 ? ambiguous[0].file.name : `${ambiguous.length} files`} could be either way round (no day is over 12). Read them as:
            </span>
            <Select value={ambiguous[0].parsed!.dayFirst ? 'day' : 'month'} onValueChange={(v) => setDayFirst(v === 'day')}>
              <SelectTrigger className="h-7 w-52 px-2 text-xs" aria-label="Date order"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="day">Day first (03/04 is 3 April)</SelectItem>
                <SelectItem value="month">Month first (03/04 is 4 March)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1 pr-2 font-medium">File</th>
              <th className="py-1 pr-2 font-medium">Readings</th>
              <th className="py-1 pr-2 font-medium">From, to</th>
              <th className="py-1 pr-2 font-medium">Lowest, highest</th>
              <th className="w-40 py-1 font-medium">Logger</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const lo = minOf(r.col.c), hi = maxOf(r.col.c);
              return (
                <tr key={r.key} className="border-t border-border align-middle">
                  <td className="max-w-56 py-1.5 pr-2">
                    <div className="truncate font-medium" title={r.f.file.name}>{r.f.file.name}</div>
                    <div className="truncate text-muted-foreground">
                      {r.f.parsed!.columns.length > 1 ? `Column ${r.col.label}` : r.f.parsed!.format === 'hobo' ? 'HOBOware export' : 'CSV'}
                      {r.col.serial ? `, serial ${r.col.serial}` : ''}{r.f.parsed!.fahrenheit ? ', °F turned into °C' : ''}
                    </div>
                    <div className="truncate text-muted-foreground">
                      {r.f.parsed!.zoneFrom === 'chosen' ? `Read in ${zoneLabel(r.f.parsed!.timeZone)}` : `${r.f.parsed!.zoneFrom === 'times' ? 'Times carry' : 'Heading gives'} ${r.f.parsed!.timeZone.split(', ').map(zoneLabel).join(', ')}`}
                    </div>
                  </td>
                  <td className="py-1.5 pr-2 tabular-nums">{r.col.c.length.toLocaleString('en-GB')}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{when(r.col.times[0])}<br />{when(r.col.times[r.col.times.length - 1])}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{deg(lo)}, {deg(hi)}</td>
                  <td className="py-1.5">
                    <Select value={r.logger} onValueChange={(v) => setChoice({ ...choice, [r.key]: v })}>
                      <SelectTrigger className={`h-7 px-2 text-xs ${twice.has(r.logger) ? 'border-destructive' : ''}`} aria-label={`Logger for ${r.f.file.name} ${r.col.label}`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SKIP}>Leave out</SelectItem>
                        {loggers.map((l) => <SelectItem key={l.id} value={l.id}>{l.label} at {ed.fmt(l.heightMm)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {unread.map((f) => (
          <p key={f.file.name} className="flex items-start gap-1.5 text-xs text-destructive">
            <CircleExclamationPoint className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {f.error ?? `No times and temperatures found in ${f.file.name}. FinnDraw reads CSV files with a time (or date and time) column and a temperature column, and HOBOware exports.`}
          </p>
        ))}
        {twice.size > 0 && <p className="text-xs text-destructive">Two files are set to the same logger. Each logger takes one set of readings.</p>}
        <DialogFooter>
          <span className="mr-auto self-center text-xs text-muted-foreground">{chosen.length} of {rows.length} matched to loggers. Readings already on these loggers are replaced.</span>
          <Button variant="outline" onClick={() => ed.closeReadingsImport()}>Cancel</Button>
          <Button disabled={!chosen.length || twice.size > 0} onClick={commit}>Import {chosen.length} {chosen.length === 1 ? 'logger' : 'loggers'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
