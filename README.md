# waios.com

The public website for WAIOS, P.B.C., deployed on Cloudflare (Workers static assets).

- public/: everything that is served (pages, images, favicon)
- public/dc-lite.js: powers the interactive heat maps on the Wellbeing Measure page
- wrangler.jsonc: tells Cloudflare to serve the public folder and run the form handler
- src/worker.js: handles every form on the site (POST /api/lead) and emails each submission to Danielle (dposa@globalwellbeinggroup.com) with a copy to Jen (jen@jennifer-moss.com), with reply-to set to the person who filled it in
- public/individual-wellbeing/: the financial wellbeing pages (overview, ten ways, research, resources, workplaces, check-in, gift and experience finder). These are generated: edit tools/individual-wellbeing/source.html, then run `python3 tools/individual-wellbeing/build.py` followed by `python3 tools/individual-wellbeing/prerender.py` (bakes each page's own section into its HTML so search engines see 17 distinct pages; needs Python Playwright)
- src/assessment.js: the private wellbeing assessment at /individual-assessment (personal access code, saved results). See tools/assessment/README.md
- public/robots.txt, public/sitemap.xml (an index of public/sitemap-pages.xml and public/individual-wellbeing/sitemap.xml): what search engines may crawl and the list of public pages. Add any new public page to sitemap-pages.xml
- public/forms.js: sends the site's forms to that handler, so nobody has to open an email app

Any push to main redeploys the site.
