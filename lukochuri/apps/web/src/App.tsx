import { MotionConfig } from 'framer-motion';
import { useEffect } from 'react';
import { Dialog, Toast } from './components/ui';
import { decodePackLink, packPayloadFrom } from '@lukochuri/content';
import { errorKey, useT } from './lib/i18n';
import { unlockAudio } from './lib/feedback';
import { useTheme } from './lib/device';
import { Game } from './screens/Game';
import { Home } from './screens/Home';
import { Online } from './screens/Online';
import { PackEditor } from './screens/PackEditor';
import { PackImport } from './screens/PackImport';
import { Packs } from './screens/Packs';
import { Room } from './screens/Room';
import { HowToPlay } from './screens/HowToPlay';
import { Settings } from './screens/Settings';
import { Setup } from './screens/Setup';
import { Welcome } from './screens/Welcome';
import { useApp } from './store/app';

export function App() {
  const { t, lang } = useT();
  const screen = useApp((s) => s.screen);
  const go = useApp((s) => s.go);
  const error = useApp((s) => s.error);
  const clearError = useApp((s) => s.clearError);
  const leaveOpen = useApp((s) => s.leaveOpen);
  const askLeave = useApp((s) => s.askLeave);
  const leaveGame = useApp((s) => s.leaveGame);
  const notice = useApp((s) => s.notice);
  const setNotice = useApp((s) => s.setNotice);
  const welcomed = useApp((s) => s.prefs.country !== null);
  useTheme();

  // A pack link (#pack=…) opens "Add this pack", then the address loses the hash.
  useEffect(() => {
    const open = () => {
      const payload = packPayloadFrom(location.hash);
      if (!payload) return;
      history.replaceState(null, '', location.pathname + location.search);
      void decodePackLink(payload).then((pack) => {
        const app = useApp.getState();
        app.setImportPack(pack);
        app.go('packImport');
      });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  // A /join/CODE link opens Online with the code filled in, then the address goes back to /.
  useEffect(() => {
    const m = /^\/join\/([a-z]{5})\/?$/i.exec(location.pathname);
    if (!m) return;
    history.replaceState(null, '', '/');
    const app = useApp.getState();
    const code = (m[1] as string).toUpperCase();
    if (app.screen === 'room' && app.room === code) return;
    app.setJoinCode(code);
    app.go('online');
  }, []);

  // Browsers keep audio locked until the first tap.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t('app.name');
  }, [lang, t]);

  // The browser or Android back button: off the home screen it goes back a step; during a game
  // it asks "Leave game?" instead, keeping an entry in history so the game page stays.
  useEffect(() => {
    if (screen === 'home') return;
    history.pushState({ lukochuri: screen }, '');
    const onPop = () => {
      const current = useApp.getState().screen;
      if (current === 'game' || current === 'room') {
        history.pushState({ lukochuri: current }, '');
        useApp.getState().askLeave(true);
      } else if (current === 'packs') {
        go(useApp.getState().packsBack);
      } else if (current === 'packEdit') {
        go('packs');
      } else {
        go('home');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [screen, go]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  return (
    <MotionConfig reducedMotion="user">
      {/* First launch asks the country before anything else; a join or pack link waits. */}
      {!welcomed && <Welcome />}
      {welcomed && screen === 'home' && <Home />}
      {welcomed && screen === 'setup' && <Setup />}
      {welcomed && screen === 'game' && <Game />}
      {welcomed && screen === 'how' && <HowToPlay />}
      {welcomed && screen === 'settings' && <Settings />}
      {welcomed && screen === 'online' && <Online />}
      {welcomed && screen === 'room' && <Room />}
      {welcomed && screen === 'packs' && <Packs />}
      {welcomed && screen === 'packEdit' && <PackEditor />}
      {welcomed && screen === 'packImport' && <PackImport />}
      <Dialog
        open={leaveOpen}
        title={t('leave.title')}
        body={screen === 'room' ? t('leave.bodyOnline') : t('leave.body')}
        confirm={t('leave.confirm')}
        cancel={t('leave.stay')}
        onConfirm={leaveGame}
        onCancel={() => askLeave(false)}
      />
      <Toast message={error ? t(errorKey(error.code)) : null} onDone={clearError} />
      <Toast message={notice ? t(notice) : null} onDone={() => setNotice(null)} />
    </MotionConfig>
  );
}
