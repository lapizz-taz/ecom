import { BUILT_IN_PACKS, DEFAULT_PACKS, isCustomPackId, toEnginePack } from '@lukochuri/content';
import { MAX_PLAYERS, MIN_PLAYERS, type PlayerView, type PublicPlayer } from '@lukochuri/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { Frame } from '../../components/Frame';
import { GameSettings } from '../../components/GameSettings';
import { Icon } from '../../components/Icon';
import { Qr } from '../../components/Qr';
import { Button, Section } from '../../components/ui';
import { feedback } from '../../lib/feedback';
import { useT } from '../../lib/i18n';
import { joinLink } from '../../lib/server';
import { useTable } from '../../lib/table';
import { useApp } from '../../store/app';
import { useOnline } from '../../store/online';

type Settings = PlayerView['settings'];

function sameSettings(patch: Partial<Settings>, settings: Settings): boolean {
  return (Object.keys(patch) as (keyof Settings)[]).every(
    (k) => JSON.stringify(patch[k]) === JSON.stringify(settings[k]),
  );
}

/** The room before a game: the code to share, who is here, and (for the host) the settings. */
export function Lobby({ view }: { view: PlayerView }) {
  const { t, n } = useT();
  const { act, host, meId, leave } = useTable();
  const code = useOnline((s) => s.code) ?? '';
  const adult = useApp((s) => s.prefs.adult);
  const setPrefs = useApp((s) => s.setPrefs);
  const customPacks = useApp((s) => s.customPacks);
  const openPacks = useApp((s) => s.openPacks);
  const roomPacks = useOnline((s) => s.packs);
  const sendPack = useOnline((s) => s.sendPack);
  // The host's own packs, and any the room has that this phone does not (a new host's).
  const custom = useMemo(() => {
    const mine = customPacks.map(toEnginePack);
    const others = roomPacks
      .filter((r) => !customPacks.some((p) => p.id === r.id))
      .map((r) => ({
        id: r.id,
        name: { en: r.name, bn: r.name },
        emoji: r.emoji,
        premium: false,
        words: Array.from({ length: r.words }),
      }));
    return [...mine, ...others];
  }, [customPacks, roomPacks]);

  // The host's taps show at once and build on each other, even before the room answers; a
  // quick second tap must not start again from the settings the room last sent.
  const [pending, setPending] = useState<Partial<Settings> | null>(null);
  const settings = useMemo(() => ({ ...view.settings, ...pending }), [view.settings, pending]);
  useEffect(() => {
    if (!pending) return;
    if (sameSettings(pending, view.settings)) return setPending(null);
    // Refused, or the room went quiet: show what the room has.
    const timer = setTimeout(() => setPending(null), 3000);
    return () => clearTimeout(timer);
  }, [pending, view.settings]);

  const changeSettings = (patch: Partial<Settings>) => {
    // A custom pack goes to the room before the settings name it.
    for (const id of patch.packIds ?? []) {
      if (!isCustomPackId(id) || settings.packIds.includes(id)) continue;
      const pack = customPacks.find((p) => p.id === id);
      if (pack) sendPack(pack);
    }
    setPending((p) => ({ ...p, ...patch }));
    act({ type: 'updateSettings', settings: patch });
  };
  // The room plays in the host's language: its cards and ready-made packs follow the host's
  // phone (set once when the room opens, and again if the host changes language in Settings).
  const lang = useApp((s) => s.prefs.lang);
  useEffect(() => {
    if (!host || settings.language === lang) return;
    const own = settings.packIds.filter((id) => isCustomPackId(id));
    changeSettings({ language: lang, packIds: [...DEFAULT_PACKS[lang], ...own] });
  }, [host, lang, settings.language]);

  const ready = view.players.filter((p) => p.connected).length;
  const problem =
    ready < MIN_PLAYERS
      ? t('setup.needPlayers', { min: n(MIN_PLAYERS) })
      : settings.packIds.length === 0
        ? t('setup.needPacks')
        : null;

  return (
    <Frame
      title={t('online.lobby')}
      lead="close"
      leadLabel={t('online.leave')}
      onLead={leave}
      footer={
        host ? (
          <>
            {problem && <p className="text-center text-sm text-fog">{problem}</p>}
            <Button
              variant="primary"
              icon="play"
              className="w-full"
              disabled={!!problem}
              data-testid="start-game"
              onClick={() => {
                feedback('tap');
                act({ type: 'startGame' });
              }}
            >
              {t('setup.start')}
            </Button>
          </>
        ) : (
          <p className="flex min-h-14 items-center justify-center gap-2 text-mist" role="status">
            <span className="size-2 animate-pulse rounded-full bg-lantern" aria-hidden="true" />
            {t('online.waitingForHost')}
          </p>
        )
      }
    >
      <div className="space-y-8">
        <ShareCard code={code} />

        <Section
          title={t('online.players', { count: n(view.players.length), max: n(MAX_PLAYERS) })}
        >
          <ul className="space-y-1.5" data-testid="lobby-players">
            <AnimatePresence initial={false}>
              {view.players.map((p) => (
                <PlayerRow
                  key={p.id}
                  player={p}
                  me={p.id === meId}
                  canManage={host && p.id !== meId}
                  onKick={() => act({ type: 'removePlayer', playerId: p.id })}
                  onMakeHost={() => act({ type: 'transferHost', playerId: p.id })}
                />
              ))}
            </AnimatePresence>
          </ul>
        </Section>

        {host ? (
          <div className="space-y-8">
            <GameSettings
              settings={settings}
              online
              adult={adult}
              onAdult={(on) => setPrefs({ adult: on })}
              custom={custom}
              onMakePack={() => openPacks('room')}
              onChange={changeSettings}
            />
          </div>
        ) : (
          <SettingsSummary view={view} />
        )}
      </div>
    </Frame>
  );
}

function ShareCard({ code }: { code: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const url = joinLink(code);
  const message = t('online.shareText', { code, url });
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async (what: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(what === 'code' ? code : url);
      feedback('tap');
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // Clipboard refused (no permission, old browser): the code is on screen anyway.
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: t('app.name'), text: message, url });
    } catch {
      // Cancelled.
    }
  };

  return (
    <section className="rounded-[var(--radius-card)] bg-dusk-2 p-5" aria-labelledby="room-code">
      <p id="room-code" className="text-center text-sm text-mist">
        {t('online.shareCode')}
      </p>
      <button
        type="button"
        onClick={() => void copy('code')}
        aria-label={`${t('online.codeLabel', { code: code.split('').join(' ') })}. ${t('common.copy')}`}
        className="mx-auto mt-1 flex min-h-16 items-center gap-3 rounded-2xl px-4 transition-colors hover:bg-dusk-3"
      >
        <span
          data-testid="room-code"
          className="tabular text-[2.75rem] leading-none font-extrabold tracking-[0.18em] text-glow"
        >
          {code}
        </span>
        <span className="text-fog">
          <Icon name={copied === 'code' ? 'check' : 'copy'} size={20} />
        </span>
      </button>
      <p className="h-5 text-center text-sm text-fog" aria-live="polite">
        {copied === 'code' ? t('common.copied') : copied === 'link' ? t('online.linkCopied') : ''}
      </p>

      <div className="mt-3 flex flex-col items-center">
        <Qr value={url} size={152} label={t('online.scanQr')} />
        <p className="mt-2 text-sm text-fog">{t('online.scanQr')}</p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2">
        {canShare ? (
          <Button icon="share" className="col-span-2" onClick={() => void share()}>
            {t('online.shareLink')}
          </Button>
        ) : (
          <>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-dusk-3 px-4 font-semibold hover:bg-line"
            >
              {t('online.shareWhatsApp')}
            </a>
            <a
              href={`fb-messenger://share/?link=${encodeURIComponent(url)}`}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-dusk-3 px-4 font-semibold hover:bg-line"
            >
              {t('online.shareMessenger')}
            </a>
          </>
        )}
        <Button
          variant="ghost"
          icon={copied === 'link' ? 'check' : 'link'}
          className="col-span-2"
          onClick={() => void copy('link')}
        >
          {t('online.copyLink')}
        </Button>
      </div>
    </section>
  );
}

function PlayerRow({
  player: p,
  me,
  canManage,
  onKick,
  onMakeHost,
}: {
  player: PublicPlayer;
  me: boolean;
  canManage: boolean;
  onKick: () => void;
  onMakeHost: () => void;
}) {
  const { t } = useT();
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="flex min-h-14 items-center gap-3 rounded-2xl bg-dusk px-3"
    >
      <span className="relative">
        <Avatar avatar={p.avatar} size={36} dim={!p.connected} />
        <span
          className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-dusk ${
            p.connected ? 'bg-glow' : 'bg-fog'
          }`}
          role="img"
          aria-label={p.connected ? t('online.connected') : t('online.disconnected')}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate font-semibold ${p.connected ? '' : 'text-fog'}`}>
          {p.name}
        </span>
        {(me || p.isHost) && (
          <span className="flex items-center gap-1 text-sm text-fog">
            {p.isHost && <Icon name="crown" size={14} className="text-glow" />}
            {[me ? t('common.you') : null, p.isHost ? t('common.host') : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </span>
      {canManage && (
        <span className="flex">
          <button
            type="button"
            onClick={onMakeHost}
            aria-label={`${t('online.makeHost')}: ${p.name}`}
            title={t('online.makeHost')}
            className="grid size-12 place-items-center rounded-xl text-fog transition-colors hover:bg-dusk-2 hover:text-paper"
          >
            <Icon name="crown" size={18} />
          </button>
          <button
            type="button"
            onClick={onKick}
            aria-label={`${t('online.kick')}: ${p.name}`}
            title={t('online.kick')}
            className="grid size-12 place-items-center rounded-xl text-fog transition-colors hover:bg-dusk-2 hover:text-paper"
          >
            <Icon name="close" size={18} />
          </button>
        </span>
      )}
    </motion.li>
  );
}

/** What everyone but the host sees: the settings, read only. */
function SettingsSummary({ view }: { view: PlayerView }) {
  const { t, n, text } = useT();
  const s = view.settings;
  const roomPacks = useOnline((st) => st.packs);
  const packs = [
    ...BUILT_IN_PACKS.filter((p) => s.packIds.includes(p.id)).map((p) => ({
      id: p.id,
      emoji: p.emoji,
      name: text(p.name),
    })),
    ...s.packIds
      .filter((id) => isCustomPackId(id))
      .map((id) => {
        const r = roomPacks.find((p) => p.id === id);
        return { id, emoji: r?.emoji ?? '✏️', name: r?.name ?? t('packs.roomCustom') };
      }),
  ];
  return (
    <Section title={t('setup.mode')}>
      <div className="rounded-2xl bg-dusk p-4">
        <p className="font-semibold">{t(`mode.${s.mode}`)}</p>
        <p className="mt-1 text-sm text-mist">{t(`mode.${s.mode}.desc`)}</p>
        <p className="mt-3 text-sm text-fog">
          {t('settings.rounds')}:{' '}
          {s.rounds === 'endless' ? t('settings.rounds.endless') : n(s.rounds)}
        </p>
        {packs.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {packs.map((p) => (
              <li key={p.id} className="rounded-full bg-dusk-2 px-3 py-1 text-sm">
                {p.emoji} {p.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-sm text-fog">{t('online.hostPicks')}</p>
    </Section>
  );
}
