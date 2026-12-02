// Chat and video models built from TDLib objects, plus formatting helpers.

export function chatKind(chat) {
  const t = chat.type || {};
  switch (t['@type']) {
    case 'chatTypeSupergroup':
      return t.is_channel ? 'ערוץ' : 'קבוצה';
    case 'chatTypeBasicGroup':
      return 'קבוצה';
    case 'chatTypePrivate':
      return "צ'אט פרטי";
    default:
      return "צ'אט";
  }
}

export function toChatItem(chat) {
  const photo = chat.photo || null;
  return {
    id: chat.id,
    title: chat.title || '',
    kind: chatKind(chat),
    photo: photo ? photo.small : null,
    photoMini: photo && photo.minithumbnail ? photo.minithumbnail.data : null,
    isProtected: !!chat.has_protected_content,
  };
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'mkv', 'mov', 'm4v', 'webm', 'avi', 'ts', '3gp', 'wmv', 'flv']);

function fileSize(file) {
  return file.size > 0 ? file.size : file.expected_size || 0;
}

export function toVideo(message, isProtected) {
  const c = message.content || {};
  if (c['@type'] === 'messageVideo' && c.video) {
    const v = c.video;
    return {
      chatId: message.chat_id,
      messageId: message.id,
      date: message.date,
      title: buildTitle(c.caption && c.caption.text, v.file_name, message.date),
      durationSec: v.duration || 0,
      fileName: v.file_name || '',
      fileId: v.video.id,
      size: fileSize(v.video),
      mime: v.mime_type || 'video/mp4',
      thumb: v.thumbnail ? v.thumbnail.file : null,
      thumbMini: v.minithumbnail ? v.minithumbnail.data : null,
      isProtected,
    };
  }
  if (c['@type'] === 'messageDocument' && c.document) {
    const d = c.document;
    const name = d.file_name || '';
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    if (!(d.mime_type || '').startsWith('video/') && !VIDEO_EXTENSIONS.has(ext)) return null;
    return {
      chatId: message.chat_id,
      messageId: message.id,
      date: message.date,
      title: buildTitle(c.caption && c.caption.text, name, message.date),
      durationSec: 0,
      fileName: name,
      fileId: d.document.id,
      size: fileSize(d.document),
      mime: d.mime_type || '',
      thumb: d.thumbnail ? d.thumbnail.file : null,
      thumbMini: d.minithumbnail ? d.minithumbnail.data : null,
      isProtected,
    };
  }
  return null;
}

export function videoKey(v) {
  return v.chatId + ':' + v.messageId;
}

function buildTitle(caption, fileName, date) {
  if (caption) {
    const line = caption
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s.length > 0);
    if (line) return line.slice(0, 90);
  }
  if (fileName && fileName.trim()) {
    const base = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName;
    return base.replace(/[_.]/g, ' ').trim().slice(0, 90);
  }
  return 'סרטון מ-' + formatDate(date);
}

const pad = (n) => String(n).padStart(2, '0');

export function formatDate(unixSeconds) {
  const d = new Date(unixSeconds * 1000);
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
}

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? h + ':' + pad(m) + ':' + pad(sec) : m + ':' + pad(sec);
}

export function formatBytes(bytes) {
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + ' GB';
  if (bytes >= 1048576) return Math.round(bytes / 1048576) + ' MB';
  return Math.round(bytes / 1024) + ' KB';
}
