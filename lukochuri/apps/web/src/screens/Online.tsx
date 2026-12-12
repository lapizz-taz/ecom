import { CODE_ALPHABET, isRoomCode, normalizeCode } from '@lukochuri/server/protocol';
import { MAX_NAME_LENGTH } from '@lukochuri/engine';
import type { MessageKey } from '@lukochuri/content/i18n';
import { useState, type FormEvent } from 'react';
import { Frame } from '../components/Frame';
import { Mascot } from '../components/Mascot';
import { Button } from '../components/ui';
import { useT } from '../lib/i18n';
import { createRoom, roomStatus } from '../lib/server';
import { useApp } from '../store/app';

const NOT_IN_ALPHABET = new RegExp(`[^${CODE_ALPHABET}]`, 'g');

/** Online room: your name, then create a room or join one with its code (or a /join link). */
export function Online() {
  const { t } = useT();
  const go = useApp((s) => s.go);
  const enterRoom = useApp((s) => s.enterRoom);
  const savedName = useApp((s) => s.onlineName);
  const joinCode = useApp((s) => s.joinCode);
  const [name, setName] = useState(savedName);
  const [code, setCode] = useState(joinCode ?? '');
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const fromLink = !!joinCode;
  const offline = typeof navigator !== 'undefined' && !navigator.onLine;

  const needName = () => {
    if (name.trim()) return false;
    setProblem('online.nameNeeded');
    document.getElementById('online-name')?.focus();
    return true;
  };

  const create = async () => {
    if (needName()) return;
    setBusy('create');
    setProblem(null);
    try {
      enterRoom(await createRoom(), name.trim());
    } catch {
      setProblem('online.serverDown');
    } finally {
      setBusy(null);
    }
  };

  const join = async (e?: FormEvent) => {
    e?.preventDefault();
    if (needName()) return;
    const c = normalizeCode(code);
    if (!isRoomCode(c)) {
      setProblem('online.codeInvalid');
      return;
    }
    setBusy('join');
    setProblem(null);
    try {
      const status = await roomStatus(c);
      if (!status.exists) setProblem('online.roomNotFound');
      else if (status.full) setProblem('online.roomFull');
      else enterRoom(c, name.trim());
    } catch {
      setProblem('online.serverDown');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Frame
      title={t('home.online')}
      lead="back"
      leadLabel={t('common.back')}
      onLead={() => go('home')}
    >
      <div className="flex flex-1 flex-col">
        <div className="flex justify-center pt-2 pb-6">
          <Mascot size={88} mood="peek" />
        </div>

        <label htmlFor="online-name" className="font-semibold">
          {t('online.yourName')}
        </label>
        <input
          id="online-name"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          onChange={(e) => {
            setName(e.target.value);
            if (problem === 'online.nameNeeded') setProblem(null);
          }}
          autoComplete="nickname"
          enterKeyHint="done"
          className="mt-2 min-h-14 rounded-2xl bg-dusk-2 px-5 text-lg font-semibold text-paper placeholder:font-normal placeholder:text-fog focus:bg-dusk-3 focus:outline-none"
        />

        {offline && (
          <p className="mt-4 rounded-2xl bg-dusk-2 px-4 py-3 text-sm">{t('online.offline')}</p>
        )}

        {!fromLink && (
          <>
            <Button
              variant="primary"
              icon="plus"
              className="mt-6 w-full"
              disabled={busy !== null || offline}
              onClick={() => void create()}
            >
              {busy === 'create' ? t('online.creating') : t('online.create')}
            </Button>
            <div className="my-6 flex items-center gap-3 text-sm text-fog" aria-hidden="true">
              <span className="h-px flex-1 bg-line" />
              {t('common.or')}
              <span className="h-px flex-1 bg-line" />
            </div>
          </>
        )}

        <form onSubmit={(e) => void join(e)} className={fromLink ? 'mt-6' : ''}>
          <label htmlFor="online-code" className="font-semibold">
            {t('online.code')}
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="online-code"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase().replace(NOT_IN_ALPHABET, '').slice(0, 5));
                if (problem === 'online.codeInvalid') setProblem(null);
              }}
              placeholder={t('online.codePlaceholder')}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              enterKeyHint="go"
              className="tabular min-h-14 min-w-0 flex-1 rounded-2xl bg-dusk-2 px-5 text-center text-2xl font-extrabold tracking-[0.3em] text-paper uppercase placeholder:font-semibold placeholder:tracking-[0.3em] placeholder:text-dusk-3 focus:bg-dusk-3 focus:outline-none"
            />
            <Button
              type="submit"
              variant={fromLink ? 'primary' : 'secondary'}
              disabled={busy !== null || offline || code.length !== 5}
            >
              {busy === 'join' ? t('online.joining') : t('online.joinButton')}
            </Button>
          </div>
        </form>

        <p role="alert" className="mt-4 min-h-6 text-center text-lantern-soft">
          {problem ? t(problem) : ''}
        </p>
      </div>
    </Frame>
  );
}
