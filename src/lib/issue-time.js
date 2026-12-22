'use strict';
const {parseDate}=require('./data-import');

// Explicit offsets describe instants. Legacy wall-clock values are Beijing time.
function issueTime(value) {
  const iso=parseDate(value);
  return iso ? Date.parse(iso) : NaN;
}
function issueStamp(value) {
  const at=issueTime(value);
  if (!Number.isFinite(at)) return '';
  const dateOnly=/^\d{4}-\d{1,2}-\d{1,2}$/.test(String(value).trim());
  return new Date(at+8*3600000).toISOString().slice(0,dateOnly?10:16).replace('T',' ');
}
module.exports={issueTime,issueStamp};
