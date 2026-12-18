import { useState } from 'react';
import { Flame, Trash, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { loggerPositions } from '@/model/mapping';
import { formatDuration, readIn, readInText, studySummary, studyTime, studyZoneText } from '@/model/results';
import { zoneChoices } from '@/model/timezones';
import type { MappingStudy } from '@/model/types';
import type { HeatView } from '@/editor/editor';
import { Row, SelectField, Stat } from './Fields';
import { useEditor } from './useEditor';
import { LoggerChart } from './LoggerChart';

const deg = (v: number | undefined) => (v === undefined ? '' : `${(Math.round(v * 10) / 10).toLocaleString('en-GB')} °C`);
const n1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString('en-GB');

/** The readings on a mapping study: import them, the figures per logger, and the heat map. */
export function StudyResults({ el }: { el: MappingStudy }) {
  const ed = useEditor();
  const sum = studySummary(ed.layout, el);
  const when = (ms: number) => studyTime(el.results, ms);
  // Say how the files were read when it isn't simply the zone the times are shown in.
  const read = readIn(el.results);
  const readNote = read.length > 1 || read.some((x) => x.fromFile || x.timeZone !== el.results?.timeZone) ? readInText(el.results) : null;
  const r = sum.range;
  const heat = ed.heat?.studyId === el.id ? ed.heat : null;
  const setHeat = (patch: Partial<HeatView>) => ed.setHeat({ studyId: el.id, mode: 'max', height: 'all', scale: 'range', ...heat, ...patch });
  const levels = Math.max(0, ...loggerPositions(el).map((g) => g.loggers.length));
  // The logger picked out on the chart: the one chosen, or the warmest.
  const [chosen, setChosen] = useState<string | null>(null);
  const warmest = sum.rows.reduce<(typeof sum.rows)[number] | null>((b, x) => (x.stats && (!b?.stats || x.stats.maxC > b.stats.maxC) ? x : b), null);
  const focus = chosen && sum.rows.some((x) => x.logger.id === chosen && x.stats) ? chosen : warmest?.logger.id ?? null;

  return (
    <div className="space-y-2 pt-2">
      <p className="text-xs font-medium text-muted-foreground">Results</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" onClick={() => ed.startReadingsImport(el.id)} title="CSV files of time and temperature, one per logger or a column per logger, or HOBOware exports. You can also drop them on the plan."><Upload />Import readings</Button>
        {el.results && <Button size="sm" variant="outline" className="text-destructive" onClick={() => ed.clearReadings(el.id)}><Trash />Remove readings</Button>}
      </div>
      {!el.results && <p className="text-[11px] text-muted-foreground">Once the study has run, import each logger's readings to see the lowest, highest and mean per logger, readings outside the zone's range and a heat map over the plan. They stay in your browser and your file.</p>}
      {el.results && sum.first !== undefined && (
        <>
          <Stat label="Loggers with readings" value={`${sum.withReadings} of ${sum.rows.length}`} />
          <SelectField
            label="Times in"
            value={el.results.timeZone ?? '_none'}
            options={[...(el.results.timeZone ? [] : [{ value: '_none', label: studyZoneText(el.results) }]), ...zoneChoices()]}
            onChange={(v) => v !== '_none' && ed.setStudyZone(el.id, v)}
          />
          {readNote && <p className="text-[11px] text-muted-foreground">Read in {readNote}.</p>}
          <Stat label="From" value={when(sum.first)} />
          <Stat label="To" value={`${when(sum.last!)} (${formatDuration((sum.last! - sum.first) / 1000)})`} />
          <Stat label="Lowest, mean, highest" value={`${deg(sum.minC)}, ${deg(sum.meanC)}, ${deg(sum.maxC)}`} />
          <Stat label="Zone range" value={r ? `${n1(r.minC)} to ${n1(r.maxC)} °C` : 'Not set'} />
          <Stat label="Readings outside it" value={<span className={sum.outside ? 'text-destructive' : undefined}>{sum.outside.toLocaleString('en-GB')}</span>} />

          <div className="rounded-md border border-border p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium"><Flame className="h-3.5 w-3.5" />Heat map</span>
              <Button size="sm" variant={heat ? 'default' : 'outline'} className="h-6 px-2 text-xs" onClick={() => (heat ? ed.setHeat(null) : setHeat({}))}>{heat ? 'Hide' : 'Show'}</Button>
            </div>
            {heat && (
              <div className="space-y-1.5">
                <SelectField
                  label="Show"
                  value={heat.mode}
                  options={[{ value: 'max', label: 'Highest of the study' }, { value: 'mean', label: 'Mean of the study' }, { value: 'min', label: 'Lowest of the study' }, { value: 'time', label: 'At a time' }]}
                  onChange={(v) => setHeat({ mode: v, timeMs: heat.timeMs ?? sum.first })}
                />
                {heat.mode === 'time' && (
                  <Row label={when(heat.timeMs ?? sum.first)}>
                    <input
                      type="range"
                      aria-label="Time"
                      className="w-full accent-primary"
                      min={sum.first}
                      max={sum.last}
                      step={60_000}
                      value={heat.timeMs ?? sum.first}
                      onChange={(e) => setHeat({ timeMs: Number(e.target.value) })}
                    />
                  </Row>
                )}
                <SelectField
                  label="Height"
                  value={String(heat.height)}
                  options={[{ value: 'all', label: 'Every height' }, ...Array.from({ length: levels }, (_, k) => ({ value: String(k + 1), label: k === 0 ? 'Lowest logger' : k === levels - 1 ? `Highest logger (${k + 1})` : `Logger ${k + 1} up` }))]}
                  onChange={(v) => setHeat({ height: v === 'all' ? 'all' : Number(v) })}
                />
                <SelectField
                  label="Colours across"
                  value={r ? heat.scale : 'readings'}
                  options={[...(r ? [{ value: 'range' as const, label: "The zone's range" }] : []), { value: 'readings' as const, label: 'The readings' }]}
                  onChange={(v) => setHeat({ scale: v })}
                />
              </div>
            )}
          </div>

          <LoggerChart study={el} focus={focus} range={r} timeMs={heat?.mode === 'time' ? heat.timeMs : undefined} onTime={(ms) => setHeat({ mode: 'time', timeMs: ms })} />

          <table className="w-full text-[11px]">
            <thead className="text-left text-muted-foreground">
              <tr><th className="font-medium">Logger</th><th className="text-right font-medium">Low</th><th className="text-right font-medium">Mean</th><th className="text-right font-medium">High</th><th className="text-right font-medium" title="Readings outside the zone's range">Out</th></tr>
            </thead>
            <tbody>
              {sum.rows.map(({ logger, stats: s }) => (
                <tr
                  key={logger.id}
                  className={cn('cursor-pointer border-t border-border hover:bg-muted/40', logger.id === focus && 'bg-primary/10')}
                  onClick={() => setChosen(logger.id)}
                  aria-selected={logger.id === focus}
                  title={s ? `${s.n} readings every ${formatDuration(s.stepS)}; mean kinetic temperature ${deg(s.mktC)}${s.outsideS ? `; ${formatDuration(s.outsideS)} outside the range, longest ${formatDuration(s.longestOutsideS)}` : ''}` : 'No readings'}>
                  <td className="py-0.5 font-mono">{logger.label} <span className="font-sans text-muted-foreground">{ed.fmt(logger.heightMm)}</span></td>
                  {s ? (
                    <>
                      <td className={cn('text-right tabular-nums', r && s.minC < r.minC && 'text-destructive')}>{n1(s.minC)}</td>
                      <td className="text-right tabular-nums">{n1(s.meanC)}</td>
                      <td className={cn('text-right tabular-nums', r && s.maxC > r.maxC && 'text-destructive')}>{n1(s.maxC)}</td>
                      <td className={cn('text-right tabular-nums', s.below + s.above ? 'text-destructive' : 'text-muted-foreground')}>{s.below + s.above}</td>
                    </>
                  ) : <td colSpan={4} className="text-right text-muted-foreground">no readings</td>}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-muted-foreground">°C. Click a logger to show it on the chart. Hover it for its reading interval, mean kinetic temperature (ΔH 83.144 kJ/mol) and time outside the range.{el.results.timeZone ? '' : " Times are as the loggers wrote them, with no zone: choose the zone the loggers were set to under Times in, and FinnDraw reads them in it."}</p>
        </>
      )}
    </div>
  );
}
