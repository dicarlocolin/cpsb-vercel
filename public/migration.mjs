export const OLD = 'https://cpsb.vercel.app';
export const NEW = 'https://dicar.lol';
const CONFIG = 'cypat-config';
const DONE = 'cypat-moved-v1';

const audioWarning = ' Your saved audio won’t transfer. Upload your WAV again in Configure to restore the alert.';

// Only transfer scoreboard preferences. Never read recordings or score history.
function preferences(config) {
  const {name, teams, columns, formulas = '', format, refreshSeconds,
    showImageScores, localTimes, scoreVersion} = config;
  if (typeof name !== 'string' || typeof teams !== 'string' ||
      typeof formulas !== 'string' || !Array.isArray(columns) ||
      !columns.every(column => typeof column === 'string') ||
      teams.split('\n').filter(line => line.trim()).length > 50 ||
      (format !== undefined && typeof format !== 'string') ||
      (refreshSeconds !== undefined && !Number.isFinite(refreshSeconds)) ||
      [showImageScores, localTimes].some(v => v !== undefined && typeof v !== 'boolean') ||
      (scoreVersion !== undefined && !Number.isInteger(scoreVersion))) {
    throw Error('Invalid scoreboard');
  }
  return {name, teams, columns, formulas, format, refreshSeconds,
    showImageScores, localTimes, scoreVersion};
}

function dialog(message, action = 'Got it', alternative) {
  const box = document.getElementById('move');
  const secondary = document.getElementById('moveOther');
  document.getElementById('moveMessage').textContent = message;
  document.getElementById('moveAction').textContent = action;
  secondary.hidden = !alternative;
  secondary.textContent = alternative || '';
  box.returnValue = '';
  box.showModal();
  return new Promise(resolve => {
    box.onclose = () => resolve(box.returnValue === 'yes');
  });
}

export async function migrate() {
  if (window.top !== window) return true;
  const url = new URL(location.href);
  if (url.origin === OLD) {
    const target = new URL('/' + url.search, NEW);
    let warning = '';
    try {
      if (target.searchParams.get('preset') !== 'lasa' && !localStorage.getItem(DONE)) {
        const config = JSON.parse(localStorage.getItem(CONFIG));
        if (config) {
          if (config.soundAlert) warning = audioWarning;
          // Fragments stay in the browser, even for long lists of aliases.
          target.searchParams.set('preset','move');
          target.hash = encodeURIComponent(JSON.stringify({
            config: preferences(config), audio: Boolean(config.soundAlert)
          }));
        } else {
          target.searchParams.set('preset','move');
          target.hash = 'empty';
        }
      }
    } catch {
      target.searchParams.set('preset','move');
      target.hash = 'failed';
    }
    await dialog('Update your bookmark to dicar.lol to skip this reminder next time. Score history stays on the old site.' + warning,
      'Continue to dicar.lol');
    location.replace(target.href);
    return false;
  }
  if (url.origin !== NEW || url.searchParams.get('preset') !== 'move') return true;
  const payload = url.hash.slice(1);
  url.hash = '';
  url.searchParams.delete('preset');
  history.replaceState(history.state, '', url.href);
  try {
    const status = localStorage.getItem(DONE);
    if (status && status !== 'empty') return true;
    if (payload === 'empty') {
      if (!status) localStorage.setItem(DONE, 'empty');
      return true;
    }
    const {config, audio} = JSON.parse(decodeURIComponent(payload));
    const next = JSON.stringify(preferences(config));
    const current = localStorage.getItem(CONFIG);
    const warning = audio ? audioWarning : '';
    const trusted = document.referrer && new URL(document.referrer).origin === OLD;
    if (!trusted || (current && current !== next)) {
      const replace = await dialog(
        (trusted ? 'This browser already has a scoreboard on dicar.lol. Use the old settings here?' :
          'This link contains scoreboard settings. Apply them to this browser?') + warning,
        trusted ? 'Use old scoreboard' : 'Apply settings', 'Keep current');
      if (!replace) {
        if (trusted) localStorage.setItem(DONE, 'kept');
        return true;
      }
    }
    localStorage.setItem(CONFIG, next);
    localStorage.setItem(DONE, 'copied');
  } catch {
    dialog('We couldn’t move your settings. Your original scoreboard is still saved on the old site. Check browser storage and reopen cpsb.vercel.app.');
  }
  return true;
}
