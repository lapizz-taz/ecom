// The table a game screen plays at. One phone: the engine runs on this phone and whoever holds
// it may press every button. Online: actions go to the room, only the host sees host controls,
// and timers are read against the server's clock.

import type { Action } from '@lukochuri/engine';
import { createContext, useContext } from 'react';

export interface Table {
  online: boolean;
  act: (action: Action) => void;
  /** May use the host's buttons (always on one phone). */
  host: boolean;
  /** Online: this phone's player. */
  meId: string | null;
  /** The server's clock minus this phone's clock, in ms (0 on one phone). */
  offset: number;
  /** The leave button (asks first). */
  leave: () => void;
  /** Game over → play again (one phone: deal at once; online: back to the lobby). */
  playAgain: () => void;
  /** Game over → home. */
  exit: () => void;
}

const noop = () => undefined;

export const TableContext = createContext<Table>({
  online: false,
  act: noop,
  host: true,
  meId: null,
  offset: 0,
  leave: noop,
  playAgain: noop,
  exit: noop,
});

export const TableProvider = TableContext.Provider;

export function useTable(): Table {
  return useContext(TableContext);
}
