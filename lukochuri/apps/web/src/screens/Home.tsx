import { motion } from 'framer-motion';
import { Frame } from '../components/Frame';
import { Icon } from '../components/Icon';
import { Mascot } from '../components/Mascot';
import { Button } from '../components/ui';
import { useT } from '../lib/i18n';
import { useInstall } from '../lib/pwa';
import { useApp } from '../store/app';

export function Home() {
  const { t, n } = useT();
  const game = useApp((s) => s.game);
  const go = useApp((s) => s.go);
  const room = useApp((s) => s.room);
  const setJoinCode = useApp((s) => s.setJoinCode);
  const resumable = game && game.phase !== 'gameOver';
  const install = useInstall();

  return (
    <Frame
      center
      footer={
        <>
          {resumable && (
            <button
              type="button"
              onClick={() => go('game')}
              className="flex min-h-16 w-full items-center gap-4 rounded-2xl bg-dusk-2 px-4 text-left transition-colors hover:bg-dusk-3"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-dusk-3 text-glow">
                <Icon name="play" size={18} />
              </span>
              <span className="flex-1">
                <span className="block font-semibold">{t('home.resume')}</span>
                <span className="block text-sm text-fog">
                  {t('home.resumeHint', {
                    round: n(game.round?.number ?? 1),
                    players: n(game.players.length),
                  })}
                </span>
              </span>
              <Icon name="forward" className="text-fog" />
            </button>
          )}
          <Button variant="primary" icon="phone" className="w-full" onClick={() => go('setup')}>
            {t('home.onePhone')}
          </Button>
          <p className="text-center text-sm text-fog">{t('home.onePhoneHint')}</p>
          <Button
            icon="globe"
            className="w-full"
            data-testid="home-online"
            onClick={() => {
              setJoinCode(null);
              go(room ? 'room' : 'online');
            }}
          >
            {t('home.online')}
          </Button>
          <p className="text-center text-sm text-fog">{t('home.onlineHint')}</p>
          <div className="grid grid-cols-2 gap-2 pt-2">
            <Button icon="spark" className="px-3! whitespace-nowrap" onClick={() => go('how')}>
              {t('home.howToPlay')}
            </Button>
            <Button
              icon="sliders"
              className="px-3! whitespace-nowrap"
              onClick={() => go('settings')}
            >
              {t('home.settings')}
            </Button>
          </div>
          {install && (
            <Button variant="ghost" icon="phone" className="w-full" onClick={() => void install()}>
              {t('home.install')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col items-center text-center">
        <motion.div
          initial={{ y: 24, opacity: 0, filter: 'blur(8px)' }}
          animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
        >
          <Mascot size={176} mood="peek" />
        </motion.div>
        <h1 className="mt-4 text-[2.75rem] leading-none font-extrabold tracking-[-0.035em]">
          {t('app.name')}
        </h1>
        <p className="mt-3 max-w-[22ch] text-lg text-balance text-mist">{t('app.tagline')}</p>
      </div>
    </Frame>
  );
}
