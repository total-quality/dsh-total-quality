'use strict';

// 仅接受小质输入框送来的内联图片。不根据用户输入读取文件路径或访问外部 URL。
const maxImageBytes = 1536 * 1024;
function bad(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}
function size(bytes, type) {
  if (type === 'png' && bytes.length >= 45 && bytes.subarray(0,16).toString('hex') === '89504e470d0a1a0a0000000d49484452') {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  if (type === 'jpeg' && bytes[0] === 255 && bytes[1] === 216) {
    let pos = 2;
    while (pos + 9 < bytes.length && bytes[pos] === 255) {
      const marker = bytes[pos+1], length = bytes.readUInt16BE(pos+2);
      if (length < 2 || pos + length + 2 > bytes.length) break;
      if ([192,193,194].includes(marker) && length >= 8) return [bytes.readUInt16BE(pos+7),bytes.readUInt16BE(pos+5)];
      if (marker === 218) break;
      pos += length + 2;
    }
  }
  bad('图片格式不正确，请重新粘贴或选择图片。',415);
}
function prepare(body) {
  if (body.images === undefined) return [];
  if (body.mode !== 'xiaozhi' || body.issueId || body.revisionFileId) bad('请在小质的普通对话中发送图片。');
  if (!Array.isArray(body.images) || !body.images.length || body.images.length > 4) bad('一次可发送 1 至 4 张图片。');
  return body.images.map((value, index) => {
    if (typeof value !== 'string' || value.length > maxImageBytes * 4 / 3 + 24) bad('图片过大，请缩小后再发送。',413);
    const prefix = /^data:image\/(jpeg|png);base64,/.exec(value);
    if (!prefix) bad('请使用 PNG 或 JPG 图片。',415);
    const encoded = value.slice(prefix[0].length);
    const data = Buffer.from(encoded,'base64');
    if (!data.length || data.length > maxImageBytes || data.toString('base64') !== encoded) bad('图片数据无效，请重新选择。');
    const type = prefix[1];
    if (size(data,type).some(n => !n || n > 2048)) bad('图片尺寸不正确，请缩小后再发送。');
    const original=body.imageNames?.[index];
    const base=typeof original==='string' && !/[\\/:*?"<>|\x00-\x1f\x7f]/.test(original)
      ? original.replace(/\.(?:webp|png|jpe?g)$/i,'').trim().slice(0,138) : '';
    const stem=!base || /^(?:image|blob)$/i.test(base) ? '图片-'+(index+1) : base;
    return {data,mediaType:'image/'+type,name:stem+'.'+(type==='jpeg'?'jpg':'png')};
  });
}

module.exports={prepare};
