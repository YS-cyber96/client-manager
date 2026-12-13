# YS Client Manager (web app)

Client follow-up, loan pipeline and CTOS report checks. Runs in the browser and can be installed on a phone ("Add to Home screen").

- **No server and no AI.** CTOS PDFs are read on the device with fixed rules (`ctos-rules.js`), using Mozilla pdf.js (`lib/`, Apache-2.0).
- **Data stays on the device.** Clients are saved in the browser (localStorage). Nothing about clients is in this repository. Use Settings → Download backup regularly.
- The rules are a first check, not bank policy. Always confirm red flags against the original report.
