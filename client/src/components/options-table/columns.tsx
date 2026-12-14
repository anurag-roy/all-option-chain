import { cn } from '@client/lib/utils';
import type { ColumnDef } from '@tanstack/react-table';
import type { OptionChainRow } from '../../types/option-chain';
import { DataTableColumnHeader } from './column-header';
import { RowOrderAction } from './order-action';
import { SelectionScore } from './selection-score';

const green = 'bg-emerald-50/60 text-emerald-800 ring-emerald-100 dark:bg-emerald-900/10 dark:text-emerald-500';
const red = 'bg-red-50/60 text-red-800 ring-red-100 dark:bg-red-900/10 dark:text-red-500';

export const DEFAULT_DELTA_FILTER = 5;

const deltaColumnFilterFn: ColumnDef<OptionChainRow>['filterFn'] = (row, _columnId, filterValue) => {
  const threshold = typeof filterValue === 'number' && !Number.isNaN(filterValue) ? filterValue : DEFAULT_DELTA_FILTER;
  const { delta, selectionScore, selectionScoreHeld } = row.original;
  const absolute = selectionScoreHeld ? selectionScore?.absoluteDelta : Math.abs(delta);

  if (absolute == null || !Number.isFinite(absolute)) {
    return false;
  }

  return absolute * 100 < threshold;
};

export const columns: ColumnDef<OptionChainRow>[] = [
  {
    id: 'optionStrike',
    header: 'Option Strike',
    accessorFn: (row) => `${row.name} ${row.strike} ${row.instrumentType}`,
    cell: ({ row }) => <div className='p-2 pl-4'>{row.getValue('optionStrike')}</div>,
  },
  {
    header: 'Stock',
    cell: ({ row }) => <div className='p-2'>{row.original.name}</div>,
  },
  {
    accessorKey: 'underlyingLtp',
    id: 'ltp',
    header: 'LTP',
    cell: ({ row }) => {
      const ltp = row.original.underlyingLtp;
      return <div className={cn('p-2 font-semibold', ltp > 0 ? green : red)}>{ltp.toFixed(2)}</div>;
    },
  },
  {
    id: 'dv',
    header: 'DV',
    cell: ({ row }) => {
      const dv = row.original.dv;
      let text = 'text-yellow-800 dark:text-yellow-500';
      const ltpChangePercent = row.original.gainLossPercent;
      if (dv && ltpChangePercent !== undefined) {
        const [min, max] = [dv, dv * -1].sort((a, b) => a - b);
        if (ltpChangePercent >= min && ltpChangePercent <= max) {
          text = 'text-emerald-800 dark:text-emerald-500';
        } else {
          text = 'text-red-800 dark:text-red-500';
        }
      }
      return (
        <div className={cn('bg-yellow-50/60 p-2 text-center dark:bg-yellow-900/20', text)}>
          {row.original.dv ? (row.original.dv * 100).toFixed(2) : '-'}
        </div>
      );
    },
  },
  {
    header: 'Strike',
    cell: ({ row }) => (
      <div className='p-2'>
        {row.original.strike} {row.original.instrumentType}
      </div>
    ),
  },
  {
    accessorKey: 'bid',
    header: 'Buyer Price',
    cell: ({ row }) => <div className='p-2'>{row.original.bid.toFixed(2)}</div>,
  },
  {
    accessorKey: 'returnValue',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Return Value' />,
    cell: ({ row }) => (
      <div
        className={cn(
          'flex h-full min-h-10 w-full items-center px-2 font-semibold',
          row.original.returnValue > 0 ? green : red
        )}
      >
        <RowOrderAction row={row} />
      </div>
    ),
    sortingFn: (rowA, rowB) => rowA.original.returnValue - rowB.original.returnValue,
  },
  {
    accessorKey: 'strikePosition',
    header: ({ column }) => <DataTableColumnHeader column={column} title='Strike Position' />,
    cell: ({ row }) => (
      <div
        className={cn(
          'flex h-full min-h-10 w-full items-center justify-end px-2 font-semibold',
          row.original.strikePositionChange && row.original.strikePositionChange > 0 ? green : red,
          row.original.strikePosition > 30 ? 'text-red-800 dark:text-red-500' : 'text-emerald-800 dark:text-emerald-500'
        )}
      >
        <span className='rounded-full px-2 py-1 ring-1 ring-gray-400 dark:ring-gray-100'>
          {row.original.strikePosition.toFixed(2)}
        </span>
      </div>
    ),
    sortingFn: (rowA, rowB) => rowA.original.strikePosition - rowB.original.strikePosition,
  },
  {
    id: 'delta',
    accessorKey: 'delta',
    filterFn: deltaColumnFilterFn,
    header: ({ column }) => <DataTableColumnHeader column={column} title='Delta (Δ)' />,
    cell: ({ row }) => {
      const { delta } = row.original;

      if (delta == null || Number.isNaN(delta)) {
        return (
          <div className='bg-gray-50/60 p-2 text-center text-gray-500 dark:bg-gray-900/20 dark:text-gray-400'>N/A</div>
        );
      }

      const deltaColor =
        delta >= 0
          ? 'bg-emerald-50/60 text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-500'
          : 'bg-red-50/60 text-red-800 dark:bg-red-900/20 dark:text-red-500';

      return <div className={cn('p-2 text-center font-medium', deltaColor)}>{(delta * 100).toFixed(7)}</div>;
    },
    sortingFn: (rowA, rowB) => Math.abs(rowA.original.delta) - Math.abs(rowB.original.delta),
  },
  {
    id: 'sigmaXI',
    accessorKey: 'sigmaXI',
    header: 'σₓᵢ %',
    cell: ({ row }) => {
      const { sigmaXI } = row.original;
      if (!sigmaXI || sigmaXI <= 0) {
        return (
          <div className='bg-gray-50/60 p-2 text-center text-gray-500 dark:bg-gray-900/20 dark:text-gray-400'>N/A</div>
        );
      }
      return (
        <div className='bg-indigo-50/60 p-2 text-center text-indigo-800 dark:bg-indigo-900/20 dark:text-indigo-500'>
          {sigmaXI.toFixed(3)}%
        </div>
      );
    },
  },
  {
    accessorKey: 'sellValue',
    header: 'Sell Value',
    cell: ({ row }) => <div className='p-2 pr-4'>{row.original.sellValue.toFixed(2)}</div>,
  },
  {
    id: 'selectionScore',
    accessorFn: (row) => row.selectionScore?.total ?? undefined,
    header: ({ column }) => <DataTableColumnHeader column={column} title='Score' />,
    cell: ({ row }) => <SelectionScore row={row.original} />,
    sortUndefined: 'last',
    sortingFn: (a, b) =>
      a.getValue<number>('selectionScore') - b.getValue<number>('selectionScore') ||
      a.original.returnValue - b.original.returnValue ||
      b.original.tradingsymbol.localeCompare(a.original.tradingsymbol),
  },
];

export const numericCols = [
  'ltp',
  'bid',
  'selectionScore',
  'returnValue',
  'strikePosition',
  'sellValue',
  'sigmaXI',
  'delta',
];

export const fillHeightCols = ['returnValue', 'strikePosition'];
