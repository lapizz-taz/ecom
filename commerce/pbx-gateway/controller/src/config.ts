// Settings from the environment (see ../.env.example).
export interface Config {
  apiUrl: string
  gatewayToken: string
  ariUrl: string
  ariUser: string
  ariPassword: string
  trunksFile: string
  trunkSyncSeconds: number
  pingSeconds: number
  wsTransport: string
  trunksOwner: { uid: number; gid: number } | null
  soundsDir: string
  asteriskSoundsDir: string
  recordingsDir: string
  healthDir: string
  publicHost: string | undefined
  httpsPort: number
  turnPort: number
}

function need(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is required`)
  return v
}

export function loadConfig(): Config {
  return {
    apiUrl: need('VD_API_URL').replace(/\/+$/, ''),
    gatewayToken: need('VD_GATEWAY_TOKEN'),
    ariUrl: (process.env.ARI_URL ?? 'http://127.0.0.1:8088/ari').replace(/\/+$/, ''),
    ariUser: process.env.ARI_USER ?? 'voicedrive',
    ariPassword: need('ARI_PASSWORD'),
    trunksFile: process.env.TRUNKS_FILE ?? '/vd/trunks.conf',
    trunkSyncSeconds: Number(process.env.TRUNK_SYNC_SECONDS ?? 60),
    pingSeconds: Number(process.env.PING_SECONDS ?? 30),
    wsTransport: process.env.WS_TRANSPORT ?? 'transport-wss',
    // uid:gid of the asterisk user, when the controller runs as another user.
    trunksOwner: /^\d+:\d+$/.test(process.env.TRUNKS_OWNER ?? '')
      ? { uid: Number(process.env.TRUNKS_OWNER!.split(':')[0]), gid: Number(process.env.TRUNKS_OWNER!.split(':')[1]) } : null,
    // Caller tunes and recording notices: written here, played by Asterisk from its own path to the same folder.
    soundsDir: process.env.SOUNDS_DIR ?? '/sounds',
    asteriskSoundsDir: process.env.ASTERISK_SOUNDS_DIR ?? '/var/lib/voicedrive/sounds',
    // Asterisk writes call recordings here (its /var/spool/asterisk/recording).
    recordingsDir: process.env.RECORDINGS_DIR ?? '/recordings',
    // Server health: files Asterisk writes every 30 seconds (database link, line registrations), and the ports of
    // the web proxy and TURN on this server.
    healthDir: process.env.HEALTH_DIR ?? '/health',
    publicHost: process.env.PUBLIC_HOST || process.env.TURN_REALM || undefined,
    httpsPort: Number(process.env.HTTPS_PORT ?? 8089),
    turnPort: Number(process.env.TURN_PORT ?? 3478),
  }
}
