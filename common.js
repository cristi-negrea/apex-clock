// Shared helpers for Apex Sub Clock-In
const SB_URL = 'https://iuyduwmeimdescaaxyvs.supabase.co';
const SB_KEY = 'sb_publishable_Jg2oNheNBsflI0puJ4S5Xw_otvXeFo1';
const TZ = 'America/Cayman';           // UTC-5 all year, no daylight saving
const TZ_OFFSET = '-05:00';

const ERRORS = {
  bad_pin: 'That PIN is not right. Try again or ask the office.',
  already_in: 'You are already clocked in. Refresh the page.',
  not_in: 'You are not clocked in. Refresh the page.',
  pick_tech: 'Pick the tech you are working with.',
  unknown_sub: 'Your name was not found. Ask the office.',
  bad_code: 'Wrong admin code.',
  locked: 'Too many wrong codes. Wait 15 minutes and try again.',
  name_exists: 'That name already exists.',
  name_required: 'Enter a name.',
  pin_4_digits: 'PIN must be exactly 4 digits.',
  code_6_digits: 'Admin code must be at least 6 digits.',
  missing_fields: 'Fill in all fields.',
  need_new_pin: 'Choose a 4-digit PIN.',
  pin_locked: 'Too many wrong PINs. Wait 15 minutes or ask the office.',
  signed_out: 'You have been signed out. Sign in again.',
  unknown_person: 'Your name was not found. Ask the office.',
  pick_job: 'Pick a job.',
  same_job: 'You are already on that job.',
  end_before_start: 'The end time is before the start time.',
  nobody_on_shift: 'Pick a tech or at least one sub for the shift.',
  tech_already_open: 'That tech already has an open job. Close it first.'
};

async function rpc(fn, args = {}) {
  let res;
  try {
    res = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'apikey': SB_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    });
  } catch (e) {
    throw new Error('No connection. Check your signal and try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const code = body && body.message;
    throw new Error(ERRORS[code] || (code ? code : 'Something went wrong. Try again.'));
  }
  if (body && body.error) {
    const err = new Error(ERRORS[body.error] || body.error);
    err.code = body.error;
    throw err;
  }
  return body;
}

const fmtTime = d => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const fmtDate = d => new Date(d).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
const caymanDay = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD
const fmtHours = h => (h == null || isNaN(h)) ? '' : h.toFixed(2);
const fmtDur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
