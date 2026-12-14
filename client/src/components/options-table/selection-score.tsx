import { Button } from '@client/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@client/components/ui/sheet';
import { cn } from '@client/lib/utils';
import type { OptionChainRow } from '@client/types/option-chain';

const scoreTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const expiryDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' });
const price = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const missing = '—';

function number(value: number | null | undefined, digits = 2, unit = '') {
  return value == null ? missing : value.toFixed(digits) + unit;
}

function rupees(value: number | null | undefined) {
  return value == null ? missing : `₹${price.format(value)}`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className='min-w-0 space-y-0.5'>
      <dt className='text-muted-foreground text-xs leading-snug'>{label}</dt>
      <dd className='font-medium tabular-nums'>{value}</dd>
    </div>
  );
}

function PointsBar({
  label,
  points,
  max,
  movement = false,
}: {
  label: string;
  points: number | null;
  max: number;
  movement?: boolean;
}) {
  return (
    <div
      className='bg-muted h-1.5 overflow-hidden rounded-full'
      {...(points === null
        ? { 'aria-hidden': true as const }
        : { role: 'progressbar', 'aria-label': `${label} points`, 'aria-valuenow': points, 'aria-valuemax': max })}
    >
      {points !== null && (
        <div
          className={cn('h-full rounded-full', movement ? 'bg-amber-500 dark:bg-amber-400' : 'bg-primary')}
          style={{ width: `${(points / max) * 100}%` }}
        />
      )}
    </div>
  );
}

function ScoreDetails({ row }: { row: OptionChainRow }) {
  const { selectionScore: score, selectionScoreHeld: held } = row;
  const inputs = score?.movementInputs;
  const buyerPrice = held ? held.buyerPrice : row.bid > 0 ? row.bid : null;
  const cashPrice = held ? inputs?.cashPrice : row.underlyingLtp;
  const sellValue = buyerPrice == null ? null : (held?.sellValue ?? row.sellValue);
  const factors = [
    { label: 'True SD', value: number(score?.trueSd, 4, ' SD'), points: score?.points.trueSd ?? null, max: 35 },
    { label: 'Return Value', value: number(score?.rvPct, 2, '%'), points: score?.points.rv ?? null, max: 25 },
    { label: 'Absolute Delta', value: number(score?.absoluteDelta, 8), points: score?.points.delta ?? null, max: 20 },
  ];
  const movementPoints = score?.points.movement ?? null;
  const available = [...factors, { points: movementPoints, max: 20 }].reduce<{ points: number; max: number }>(
    (subtotal, { points, max }) =>
      points === null ? subtotal : { points: subtotal.points + points, max: subtotal.max + max },
    { points: 0, max: 0 }
  );
  const total = score?.total ?? null;
  const isIncomplete = total === null;
  const settlementLabel =
    inputs?.expirySettlement != null
      ? `Previous expiry settlement (${expiryDate.format(new Date(inputs.expirySettlementDate))})`
      : 'Previous expiry settlement';

  return (
    <>
      <SheetHeader className='shrink-0 gap-1 border-b px-5 py-4 pr-14 sm:pl-6'>
        <SheetTitle className='text-lg font-semibold'>
          {row.name} {row.strike} {row.instrumentType}
        </SheetTitle>
        <SheetDescription className='flex flex-wrap gap-x-3 gap-y-0.5 text-xs'>
          <span>Expiry {expiryDate.format(new Date(row.expiry))}</span>
          {score && (
            <span>
              {held ? 'Last available' : 'Calculated'}{' '}
              <time dateTime={score.calculatedAt}>{scoreTime.format(new Date(score.calculatedAt))} IST</time>
            </span>
          )}
        </SheetDescription>
      </SheetHeader>

      <div className='min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6'>
        <dl className='bg-muted/35 grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border p-3 sm:grid-cols-4'>
          <Metric label='Cash LTP' value={rupees(cashPrice)} />
          <Metric label='Strike' value={`${price.format(row.strike)} ${row.instrumentType}`} />
          <Metric label='Buyer Price' value={rupees(buyerPrice)} />
          <Metric label='Sell Value' value={rupees(sellValue)} />
        </dl>

        <section className='space-y-2.5' aria-label='Score breakdown'>
          <h3 className='font-semibold'>Score breakdown</h3>
          {factors.map(({ label, value, points, max }) => (
            <div key={label} className='bg-card space-y-2 rounded-lg border px-3 py-2.5'>
              <dl className='flex items-center justify-between gap-4 tabular-nums'>
                <div className='min-w-0'>
                  <dt className='font-medium'>{label}</dt>
                  <dd className='text-muted-foreground text-xs'>{value}</dd>
                </div>
                <div className='shrink-0 text-right font-semibold'>
                  <dt className='sr-only'>{label} points</dt>
                  <dd>
                    {number(points, label === 'Absolute Delta' ? 3 : 2)} / {max}
                  </dd>
                </div>
              </dl>
              <PointsBar label={label} points={points} max={max} />
            </div>
          ))}

          <section className='space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/8 p-3.5 dark:border-amber-400/30 dark:bg-amber-400/8'>
            <div className='flex items-center justify-between gap-3'>
              <h4 className='font-semibold text-amber-800 dark:text-amber-300'>IM-SDM</h4>
              {inputs?.frozen && <span className='text-muted-foreground text-xs'>Frozen cash LTP</span>}
            </div>
            <dl className='grid grid-cols-3 gap-2'>
              <Metric label='SDM' value={number(score?.sdm, 2, ' SD')} />
              <Metric label='IDM' value={number(score?.idm, 2, ' SD')} />
              <Metric label='Combined IM-SDM' value={number(score?.combinedImSdm)} />
            </dl>
            <div className='space-y-2'>
              <dl className='flex items-center justify-between gap-3 tabular-nums'>
                <dt className='text-muted-foreground text-xs'>IM-SDM points</dt>
                <dd className='text-base font-semibold'>{number(movementPoints)} / 20</dd>
              </dl>
              <PointsBar label='IM-SDM' points={movementPoints} max={20} movement />
            </div>
            <div className='space-y-2.5 border-t border-amber-500/20 pt-3 dark:border-amber-400/20'>
              <h5 className='text-xs font-semibold'>Reference inputs</h5>
              <dl className='grid grid-cols-2 gap-x-4 gap-y-3'>
                <Metric label={settlementLabel} value={rupees(inputs?.expirySettlement)} />
                <Metric label='Previous official close' value={rupees(inputs?.previousClose)} />
                <Metric label='Cash LTP used' value={rupees(inputs?.cashPrice)} />
                <Metric label='Daily SD1' value={rupees(score?.dailySdPoints)} />
                <Metric label='Elapsed sessions (N)' value={number(inputs?.sessionsElapsed, 0)} />
              </dl>
            </div>
          </section>
        </section>
      </div>

      <SheetFooter className='gap-2 border-t px-5 py-3 tabular-nums sm:px-6'>
        {isIncomplete && available.max > 0 && (
          <div className='text-muted-foreground flex items-center justify-between gap-2 text-xs'>
            <span>Available subtotal</span>
            <span className='text-foreground font-medium'>
              {number(available.points)} / {available.max}
            </span>
          </div>
        )}
        <div className='bg-muted/50 flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <div>
            <p className='text-xs font-medium'>Overall score</p>
            {isIncomplete && <p className='text-muted-foreground text-xs'>{score ? 'Incomplete' : 'No score yet'}</p>}
          </div>
          <p className='text-lg font-semibold'>{number(total)} / 100</p>
        </div>
      </SheetFooter>
    </>
  );
}

export function SelectionScore({ row }: { row: OptionChainRow }) {
  const score = row.selectionScore;
  const value = number(score?.total);

  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant='ghost'
            aria-label={`${row.name} ${row.strike} ${row.instrumentType} score, ${score?.total == null ? 'unavailable' : value}`}
            className='h-auto min-h-10 flex-col items-end gap-0 px-3 py-1.5 tabular-nums'
          />
        }
      >
        <span className={score?.total == null ? 'text-muted-foreground font-normal' : 'font-semibold'}>{value}</span>
        {row.selectionScoreHeld && score && (
          <time dateTime={score.calculatedAt} className='text-muted-foreground text-[11px] font-normal'>
            {scoreTime.format(new Date(score.calculatedAt))} IST
          </time>
        )}
      </SheetTrigger>
      <SheetContent className='gap-0 data-[side=right]:w-full motion-reduce:transition-none data-[side=right]:sm:max-w-lg'>
        <ScoreDetails row={row} />
      </SheetContent>
    </Sheet>
  );
}
