# Apex Clock

Clock-in app for Apex Group: sub-contractors clock in with a tech, techs clock into jobs, and the office manages people, schedules and reports.

- `index.html` – staff page (subs and techs sign in, clock in/out, see their hours and schedule)
- `admin.html` – office page (protected by the admin code)
- `common.js` – shared helpers and Supabase RPC calls
- `report.js` – shift pairing, tech summaries and job matching (no DOM)
- `guide.html` – source of the PDF guide for Rajive

Hosting: static files on Vercel (project `apex-clock`, domain clock.apexgroup.ky).
Data: Supabase, schema `apexclock`. The browser only calls `public.clock_*` functions; tables are not exposed.
