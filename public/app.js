// 頁面有兩條獨立連線：播放器用 HTTP 抓影音，聊天室用 Socket.IO 收事件。
const $ = (id) => document.getElementById(id);
const video = $('video');
const id = new URLSearchParams(location.search).get('room') || 'demo';
let me,
  room,
  socket,
  player,
  retry,
  lastMessage = null,
  broadcast = null;
let pendingCreate = false;

async function api(path, body) {
  const options =
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        };
  const res = await fetch('/api/' + path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '操作失敗，請重新整理後再試。');
  return data;
}

function stopPlayer() {
  clearTimeout(retry);
  video.onerror = null;
  player?.destroy();
  player = null;
  video.removeAttribute('src');
  video.load();
}
function play() {
  stopPlayer();
  // m3u8 是片段的播放清單。清單一直更新，所以可以一直接著播。
  const url = new URL('/live/' + id + '/index.m3u8', location.origin);
  // 本機 HTTP 直接取用影音埠；雲端 HTTPS 由 Caddy 轉送同一網址的 /live/。
  if (url.protocol === 'http:') url.port = '8888';
  const recover = () => {
    clearTimeout(retry);
    $('notice').textContent = '正在重新取得直播畫面…';
    retry = setTimeout(() => {
      if (broadcast) play();
    }, 2500);
  };
  video.onplaying = () => {
    $('notice').textContent = '';
  };
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.onerror = recover;
    video.src = url;
  } else if (window.Hls?.isSupported()) {
    // 瀏覽器無法直接讀取 HLS 時，hls.js 負責把片段交給 video。
    player = new Hls();
    player.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) recover();
    });
    player.loadSource(url.href);
    player.attachMedia(video);
  } else {
    $('notice').textContent = '此瀏覽器無法播放 HLS，請改用新版 Safari 或 Chrome。';
    return;
  }
  video.play().catch(() => {
    /* 瀏覽器限制自動播放時，可以手動按播放。 */
  });
}
function updateStatus(state) {
  const next = state.live ? state.broadcast : null;
  $('status').textContent = next ? '直播中' : '離線';
  $('status').classList.toggle('on', Boolean(next));
  $('standby').hidden = Boolean(next);
  video.hidden = !next;
  if (next === broadcast) return;
  broadcast = next;
  if (next) play();
  else {
    stopPlayer();
    $('notice').textContent = '本場直播已結束。';
  }
}

function openPanel(panel, title) {
  for (const name of ['authForm', 'roomForm', 'profile', 'keyPanel'])
    $(name).hidden = name !== panel;
  $('dialogTitle').textContent = title;
  $('formError').textContent = '';
  if (!$('dialog').open) $('dialog').showModal();
}
$('close').onclick = () => $('dialog').close();
$('dialog').onclose = () => {
  $('rtmpKey').value = '';
  $('rtmpsKey').value = '';
  $('authForm').reset();
  pendingCreate = false;
};
$('account').onclick = () => openPanel(me ? 'profile' : 'authForm', me ? me.name : '登入 Little Live');
$('create').onclick = () => {
  pendingCreate = !me;
  openPanel(me ? 'roomForm' : 'authForm', me ? '建立直播間' : '先登入，再建立直播間');
};
$('authForm').onsubmit = async (event) => {
  event.preventDefault();
  try {
    await api(
      'account/' + (event.submitter?.value || 'login'),
      Object.fromEntries(new FormData(event.target)),
    );
    if (pendingCreate) location.assign('/?create=1');
    else location.reload(); // 用新的登入 Cookie 重建聊天連線。
  } catch (e) {
    $('formError').textContent = e.message;
  }
};
$('logout').onclick = async () => {
  try {
    await api('logout', {});
    location.reload();
  } catch (e) {
    $('formError').textContent = e.message;
  }
};
$('roomForm').onsubmit = async (event) => {
  event.preventDefault();
  try {
    const result = await api('rooms', Object.fromEntries(new FormData(event.target)));
    location.assign('/?room=' + result.id);
  } catch (e) {
    $('formError').textContent = e.message;
  }
};
async function showKey(protocol) {
  try {
    const info = await api('rooms/' + id + '/key', protocol ? { protocol } : undefined);
    openPanel('keyPanel', 'OBS 推流設定');
    const secure = info.server.startsWith('rtmps://');
    $('rtmpsPanel').hidden = !secure;
    $('rtmpsUrl').value = secure ? info.server : '';
    $('rtmpsKey').value = secure ? info.key : '';
    $('rtmpUrl').value = info.rtmpServer || info.server;
    $('rtmpKey').value = info.rtmpKey || info.key;
    for (const name of ['rtmp', 'rtmps']) {
      $(name + 'Key').type = 'password';
      $(name + 'Reveal').textContent = '顯示金鑰';
    }
    if (protocol) $('formError').textContent = '已換發 ' + protocol.toUpperCase() + ' 金鑰。';
  } catch (e) {
    $('formError').textContent = $('notice').textContent = e.message;
  }
}
$('settings').onclick = () => showKey();
for (const name of ['rtmp', 'rtmps']) {
  const key = $(name + 'Key');
  const reveal = $(name + 'Reveal');
  reveal.onclick = () => {
    const hidden = key.type === 'password';
    key.type = hidden ? 'text' : 'password';
    reveal.textContent = hidden ? '隱藏金鑰' : '顯示金鑰';
    if (hidden) key.select();
  };
  $(name + 'Rotate').onclick = () => {
    if (confirm('確定重設 ' + name.toUpperCase() + ' 金鑰？舊金鑰下次開播時會失效。')) showKey(name);
  };
}
$('demo').onclick = async () => {
  $('demo').disabled = true;
  try {
    $('notice').textContent = '正在啟動測試影音…';
    await api('demo', {});
  } catch (e) {
    $('notice').textContent = e.message;
  } finally {
    $('demo').disabled = false;
  }
};

function connectChat() {
  socket = io();
  socket.on('connect', () => {
    $('connected').textContent = '已連線';
    socket.emit('join', { room: id, after: lastMessage });
  });
  socket.on('disconnect', () => {
    $('connected').textContent = '重新連線中';
  });
  socket.on('status', updateStatus);
  socket.on('messages', (rows) => {
    // null 代表首次載入；0 代表已讀過一個目前還沒有留言的房間。
    lastMessage ??= 0;
    for (const msg of rows) {
      if (msg.id <= lastMessage) continue;
      lastMessage = msg.id;
      $('empty')?.remove();
      const item = document.createElement('article');
      const author = document.createElement('b'),
        time = document.createElement('time'),
        body = document.createElement('p');
      // 使用 textContent 顯示使用者輸入，即使留言含有 HTML 也只當文字顯示。
      author.textContent = msg.name;
      time.textContent = new Date(msg.sent).toLocaleTimeString('zh-TW', {
        hour: '2-digit',
        minute: '2-digit',
      });
      body.textContent = msg.body;
      item.append(author, time, body);
      $('log').append(item);
      if ($('log').children.length > 100) $('log').firstElementChild.remove();
    }
    $('log').scrollTop = $('log').scrollHeight;
  });
}
$('chat').onsubmit = (event) => {
  event.preventDefault();
  if (!me) return openPanel('authForm', '登入後加入聊天');
  if (!socket?.connected) {
    $('notice').textContent = '聊天室連線中，請稍後送出。';
    return;
  }
  const body = $('message').value.trim();
  if (!body) return;
  $('send').disabled = true;
  socket.timeout(5000).emit('say', body, (timeout, result) => {
    $('send').disabled = false;
    if (timeout || result?.error)
      $('notice').textContent = result?.error || '尚未收到送出確認，請查看聊天室。';
    else if ($('message').value.trim() === body) $('message').value = '';
  });
};
async function init() {
  const [user, rooms] = await Promise.all([api('me'), api('rooms')]);
  me = user;
  room = rooms.find((item) => item.id === id);
  for (const r of rooms) $('rooms').add(new Option(r.title, r.id));
  $('rooms').onchange = () => location.assign('/?room=' + $('rooms').value);
  if (!room) {
    $('rooms').selectedIndex = -1;
    $('title').textContent = $('screenTitle').textContent = '找不到直播間';
    $('screenHint').textContent = '請從上方選單切換直播間。';
    $('description').textContent = '';
    $('connected').textContent = '離線';
    return;
  }
  $('rooms').value = id;
  $('account').textContent = me?.name || '登入 / 註冊';
  $('title').textContent = room.title;
  document.title = room.title + '｜Little Live';
  $('demo').hidden = id !== 'demo';
  $('settings').hidden = !me || me.id !== room.owner;
  if (id !== 'demo')
    $('description').textContent =
      me?.id === room.owner
        ? '從 OBS 推流設定取得金鑰，即可開始這個房間的直播。'
        : '主播開播時，這裡會自動顯示直播畫面。';
  if (!me) {
    $('message').placeholder = '登入後即可留言';
    $('send').textContent = '登入';
  }
  connectChat();
  if (me && new URLSearchParams(location.search).has('create')) openPanel('roomForm', '建立直播間');
}
init().catch((e) => {
  $('notice').textContent = e.message;
});
