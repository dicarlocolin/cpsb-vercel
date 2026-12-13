import {createSoundStore} from './sound-storage.mjs';

export const OLD = 'https://cpsb.vercel.app';
export const NEW = 'https://dicar.lol';
const CONFIG = 'cypat-config';
const KEYS = [CONFIG, 'cypat-details-height', 'cypat-observations-v1'];
const DONE = 'cypat-moved-v1';
const PREFIX = '#cpsb-v1=';

export async function snapshot(storage, sounds) {
  const values = Object.fromEntries(KEYS.map(k => [k, storage.getItem(k)]).filter(([,v]) => v !== null));
  const alert = JSON.parse(values[CONFIG] ?? 'null')?.soundAlert;
  const sound = alert?.soundId ? await sounds.get(alert.soundId) : null;
  if (alert?.soundId && !sound?.bytes) throw Error('Missing recording');
  return {values, sound};
}

// Fragments never reach the web server. Keep audio and large snapshots out of URLs.
export function fragment(packet) {
  if (packet.sound || JSON.parse(packet.values[CONFIG] ?? 'null')?.soundAlert?.dataUrl) return null;
  const json = JSON.stringify(packet.values);
  if (json.length > 64000) return null;
  const encoded = encodeURIComponent(json);
  return encoded.length <= 64000 ? PREFIX + encoded : null;
}

export async function restore(storage, sounds, {values, sound}, replace) {
  if (storage.getItem(DONE)) return 'seen';
  const keys = KEYS.filter(k => Object.hasOwn(values,k));
  if (!keys.length) return 'empty';
  if (keys.some(k => typeof values[k] !== 'string')) throw Error('Invalid snapshot');
  const config = JSON.parse(values[CONFIG] ?? 'null');
  if (keys.includes(CONFIG) && (!Array.isArray(config?.columns) ||
      typeof config.teams !== 'string' || typeof config.formulas !== 'string')) throw Error('Invalid settings');
  if (values[KEYS[2]]) JSON.parse(values[KEYS[2]]);
  const previous = new Map(keys.map(k => [k,storage.getItem(k)]));
  if (keys.some(k => previous.get(k) !== null && previous.get(k) !== values[k]) && !await replace()) {
    storage.setItem(DONE,'kept');
    return 'kept';
  }
  const next = {...values};
  let soundId;
  const written = [];
  try {
    if (config?.soundAlert?.soundId) {
      if (!sound?.bytes) throw Error('Missing recording');
      soundId = await sounds.save(sound);
      config.soundAlert.soundId = soundId;
      next[CONFIG] = JSON.stringify(config);
    }
    for (const key of keys) {
      storage.setItem(key,next[key]);
      written.push(key);
    }
    storage.setItem(DONE,'copied');
    return 'copied';
  } catch (error) {
    for (const key of written.reverse()) {
      if (previous.get(key) === null) storage.removeItem(key);
      else storage.setItem(key,previous.get(key));
    }
    if (soundId) await sounds.remove(soundId);
    throw error;
  }
}

function dialog(message, action, alternative) {
  const box = document.getElementById('move');
  const primary = document.getElementById('moveAction');
  const secondary = document.getElementById('moveOther');
  document.getElementById('moveMessage').textContent = message;
  primary.textContent = action;
  secondary.hidden = !alternative;
  secondary.textContent = alternative || '';
  box.showModal();
  return new Promise(resolve => {
    box.onclose = () => resolve(box.returnValue === 'yes');
    box.returnValue = '';
  });
}

function sendInTab(packet, target) {
  const box = document.getElementById('move');
  const button = document.getElementById('moveAction');
  const message = document.getElementById('moveMessage');
  message.textContent = 'Open dicar.lol in a new tab to copy your scoreboard and saved history directly between tabs. Your original data will stay here.';
  button.textContent = 'Move to dicar.lol';
  box.oncancel = event => event.preventDefault();
  let tab;
  button.onclick = event => {
    event.preventDefault();
    tab = window.open(target+'#cpsb-tab','_blank');
    if (!tab) message.textContent = 'Allow a new tab for this site and try again, or open dicar.lol without copying your data.';
  };
  document.getElementById('moveSkip').hidden = false;
  window.addEventListener('message', event => {
    if (!tab || event.origin !== NEW || event.source !== tab) return;
    if (event.data === 'cpsb-ready') tab.postMessage({type:'cpsb-data',packet}, NEW);
    if (event.data === 'cpsb-done' || event.data === 'cpsb-kept') {
      try { localStorage.setItem(DONE,'sent'); } catch {}
      const destination = new URL(target);
      if (event.data === 'cpsb-kept') destination.searchParams.delete('preset');
      location.replace(destination.href);
    }
  });
  box.showModal();
}

function receiveInTab(source) {
  return new Promise((resolve,reject) => {
    function receive(event) {
      if (event.origin !== OLD || event.source !== source || event.data?.type !== 'cpsb-data') return;
      clearTimeout(timer);
      window.removeEventListener('message',receive);
      resolve(event.data.packet);
    }
    const timer = setTimeout(() => {
      window.removeEventListener('message',receive);
      reject(Error('Transfer timed out'));
    },15000);
    window.addEventListener('message',receive);
    source.postMessage('cpsb-ready',OLD);
  });
}

export async function migrate() {
  const {origin,hash,search} = location;
  if (window.top !== window) return true;
  if (origin === OLD) {
    // Keep the old app working until both production aliases serve this release.
    try {
      const response = await fetch(NEW+'/move-ready.txt', {
        credentials:'omit', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(5000)
      });
      if (!response.ok || (await response.text()).trim() !== 'cpsb-migration-v1') return true;
    } catch { return true; }
    const target = NEW + '/' + search;
    try {
      if (localStorage.getItem(DONE)) location.replace(target);
      else {
        const packet = await snapshot(localStorage,createSoundStore());
        const suffix = fragment(packet);
        if (suffix === null || hash === '#move-in-tab') sendInTab(packet,target);
        else location.replace(target + suffix);
      }
    } catch { location.replace(target+'#cpsb-failed'); }
    return false;
  }
  if (origin !== NEW || !hash.startsWith('#cpsb-')) return true;
  const clean = new URL(location.href);
  clean.hash = '';
  history.replaceState(history.state,'',clean);
  function protectSavedBoard() {
    // A legacy /lasa bookmark must not overwrite a saved board during transfer.
    clean.searchParams.delete('preset');
    history.replaceState(history.state,'',clean);
  }
  try {
    const source = hash === '#cpsb-tab' && window.opener;
    let packet;
    if (source) packet = await receiveInTab(source);
    else if (hash.startsWith(PREFIX) && document.referrer && new URL(document.referrer).origin === OLD)
      packet = {values:JSON.parse(decodeURIComponent(hash.slice(PREFIX.length)))};
    else throw Error('Unverified source');
    const result = await restore(localStorage,createSoundStore(),packet,() =>
      dialog('This browser already has data on dicar.lol. Which scoreboard would you like to keep here?', 'Use old scoreboard','Keep current'));

    if (result === 'kept') protectSavedBoard();
    if (result === 'copied') {
      const confirmation = dialog('You can now access it from dicar.lol on any device. Your data has been migrated automatically.','Got it');
      if (source) await confirmation;
    }
    if (source && !source.closed) {
      source.postMessage(result === 'kept' ? 'cpsb-kept' : 'cpsb-done',OLD);
      window.close();
    }
    if (result === 'empty' && !localStorage.getItem(DONE)) {
      localStorage.setItem(DONE,'empty');
      dialog('You can now access it from dicar.lol on any device. There was no saved scoreboard on this browser.','Got it');
    }
  } catch {
    protectSavedBoard();
    dialog('We couldn’t copy your data. Your original scoreboard is still on cpsb.vercel.app. Check that browser storage is allowed, then try a direct tab transfer.','Retry transfer','Continue').then(retry => {
      if (retry) location.replace(OLD+'/#move-in-tab');
    });
  }
  return true;
}
