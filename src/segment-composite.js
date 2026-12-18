import { SegmentPushError } from './segment-audience.js';

export const MAX_OFFICIAL_MESSAGES = 5;
export const MAX_OFFICIAL_IMAGE_URL_LENGTH = 2000;

function readString(value, label) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new SegmentPushError(label + '格式不正確。');
  return value.trim();
}

function requireInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SegmentPushError('推播內容格式不正確。');
  }
}

function isHttpsImageUrl(value) {
  if (value.length > MAX_OFFICIAL_IMAGE_URL_LENGTH || !/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

function makeImageMessage(originalContentUrl, preview) {
  const previewImageUrl = preview || originalContentUrl;
  if (!isHttpsImageUrl(originalContentUrl) || !isHttpsImageUrl(previewImageUrl)) {
    throw new SegmentPushError('圖片與預覽網址必須為有效的 HTTPS 網址。');
  }
  return { type: 'image', originalContentUrl, previewImageUrl };
}

function readImageMessages(input, textPresent) {
  const original = readString(input.originalContentUrl, '圖片網址');
  const preview = readString(input.previewImageUrl, '圖片預覽網址');
  if (!Object.hasOwn(input, 'images')) {
    if (!original && preview) throw new SegmentPushError('請先提供圖片網址。');
    return original ? [makeImageMessage(original, preview)] : [];
  }
  if (original || preview) throw new SegmentPushError('請使用單一方式提供圖片內容。');
  if (!Array.isArray(input.images)) throw new SegmentPushError('圖片清單格式不正確。');
  const imageLimit = MAX_OFFICIAL_MESSAGES - (textPresent ? 1 : 0);
  if (input.images.length > imageLimit) {
    throw new SegmentPushError(textPresent
      ? '有文字時最多可加入 4 張圖片。'
      : '每次推播最多可加入 5 張圖片。');
  }
  return input.images.map((image, index) => {
    if (!image || typeof image !== 'object' || Array.isArray(image)) {
      throw new SegmentPushError('第 ' + (index + 1) + ' 張圖片格式不正確。');
    }
    const imageUrl = readString(image.originalContentUrl, '圖片網址');
    if (!imageUrl) throw new SegmentPushError('請先提供第 ' + (index + 1) + ' 張圖片的網址。');
    const previewUrl = readString(image.previewImageUrl, '圖片預覽網址');
    return makeImageMessage(imageUrl, previewUrl);
  });
}

export function buildOfficialImageMessages(input) {
  requireInput(input);
  const messages = readImageMessages(input, false);
  if (!messages.length) throw new SegmentPushError('請上傳圖片或提供 HTTPS 圖片網址。');
  return messages;
}

// Build only LINE's ordinary text/image message objects. Preview persists this
// exact ordered array, so send can continue to use the existing snapshot and
// retry protections without accepting content again from the client.
export function buildCompositeMessages(input) {
  requireInput(input);
  const text = readString(input.text, '文字內容');
  if (text.length > 5000) throw new SegmentPushError('文字內容不可超過 5000 字。');
  const order = input.messageOrder === undefined ? 'text_first' : input.messageOrder;
  if (!['text_first', 'image_first'].includes(order)) throw new SegmentPushError('文字與圖片順序不正確。');
  const images = readImageMessages(input, Boolean(text));
  if (!text && !images.length) throw new SegmentPushError('請輸入文字或加入圖片。');
  if (!text) return images;
  const textMessage = { type: 'text', text };
  return order === 'image_first' ? [...images, textMessage] : [textMessage, ...images];
}
