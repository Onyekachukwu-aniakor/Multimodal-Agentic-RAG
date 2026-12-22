// Builds the eval fixtures in tests/evals/fixtures/ (committed, so evals don't need this script).
// One fictional company, "Kestrel Labs", with each fact in exactly one file, so every question has one right source.
// Text, PDF and images are drawn here; the speech uses Windows text-to-speech (System.Speech), so the audio
// and video only rebuild on Windows. ffmpeg comes from the media worker's ffmpeg-static.
//
//   pnpm --filter @mrag/api eval:fixtures            (skips files that exist; --force rebuilds them)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import sharp from "sharp";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "fixtures");
const force = process.argv.includes("--force");
mkdirSync(OUT, { recursive: true });

const ffmpeg: string = createRequire(path.resolve(here, "../../../media-worker/package.json"))("ffmpeg-static");

async function make(name: string, build: (file: string) => Promise<void> | void) {
  const file = path.join(OUT, name);
  if (existsSync(file) && !force) return console.log(`= ${name}`);
  await build(file);
  console.log(`+ ${name}`);
}

// ---------- text: the employee handbook (several chunks, so retrieval must pick the right one) ----------
const filler = (topic: string) =>
  `This section of the handbook explains how ${topic} works at Kestrel Labs. Policies are reviewed every year by the people team, ` +
  `and the latest version always lives in the shared handbook folder. If anything here is unclear, ask your manager or the people team; ` +
  `they would rather answer a question early than fix a misunderstanding later. Teams may add their own guidance, but it can't contradict this handbook.`;

const HANDBOOK = `# Kestrel Labs Employee Handbook

## 1. Working hours and the office

${filler("the working week")}

Our core hours are 10:00 to 16:00 local time, when everyone should be reachable. Office days are Tuesday and Thursday: on those days every team works from the office, and the rest of the week you may work remotely. Meeting rooms are booked through the calendar; please release a room you no longer need.

## 2. Time off

${filler("time off")}

Full-time staff get 24 days of paid time off a year, plus public holidays. Up to 5 unused days carry over into the next year; anything beyond that expires on 31 March. Please request time off at least two weeks ahead for anything longer than three days. Sick days are separate from paid time off and don't need to be requested in advance.

## 3. Expenses and travel

${filler("expenses and travel")}

Meals while travelling for work are reimbursed up to $75 a day. Submit receipts within 30 days through the Ledgerly expense portal. Book trains rather than flights for any journey under four hours. Hotels are booked through the travel desk, which also arranges visas where needed.

## 4. Security

${filler("security")}

Building badges are re-issued every 90 days. Report a lost badge to the security team within 24 hours. Lock your screen whenever you leave your desk, and never share your password, even with the IT team. Company laptops use full-disk encryption, which IT turns on before you receive the machine.

## 5. Equipment

${filler("equipment")}

New hires choose a 14-inch or a 16-inch laptop on their first day. An external monitor, keyboard and headset are available on request from the IT desk. Equipment is replaced every three years, or sooner if it breaks.

## 6. Onboarding

${filler("onboarding")}

Every new hire is paired with an onboarding buddy for their first six weeks. The buddy is someone from a different team, so new colleagues meet people beyond their own team early on. Your manager sets three goals with you for your first 90 days.

## 7. Learning and development

${filler("learning and development")}

Each employee has a yearly learning budget of $1,500 for courses, books and conferences. Ask your manager before booking anything over $500. Internal talks take place every second Wednesday at 15:00.
`;

// ---------- canvas helpers ----------
function canvas(w: number, h: number, bg = "#ffffff") {
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  return { c, ctx };
}
function text(ctx: SKRSContext2D, s: string, x: number, y: number, size: number, color = "#111827", weight = "normal", font = "Arial") {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

/** The PDF's chart page: a picture only, so the page has no extractable text and gets a caption. */
function revenueChart(): Buffer {
  const { c, ctx } = canvas(1200, 800);
  text(ctx, "Revenue by region, Q3 2026 ($ millions)", 60, 80, 40, "#111827", "bold");
  const bars: Array<[string, number, string]> = [
    ["North America", 2.1, "#2563eb"],
    ["Europe", 1.3, "#7c3aed"],
    ["Asia-Pacific", 0.6, "#059669"],
    ["Latin America", 0.2, "#d97706"],
  ];
  const base = 680;
  ctx.strokeStyle = "#9ca3af";
  ctx.beginPath();
  ctx.moveTo(80, base);
  ctx.lineTo(1140, base);
  ctx.stroke();
  bars.forEach(([label, value, color], i) => {
    const x = 120 + i * 260;
    const h = (value / 2.4) * 500;
    ctx.fillStyle = color;
    ctx.fillRect(x, base - h, 160, h);
    text(ctx, value.toFixed(1), x + 50, base - h - 16, 34, "#111827", "bold");
    text(ctx, label, x, base + 44, 28);
  });
  return c.toBuffer("image/png");
}

function whiteboard(): Buffer {
  const { c, ctx } = canvas(1400, 1000, "#fbfbf8");
  ctx.strokeStyle = "#d1d5db";
  ctx.lineWidth = 16;
  ctx.strokeRect(8, 8, 1384, 984);
  text(ctx, "SPRINT 42 PLAN", 90, 150, 84, "#1d4ed8", "bold", "Comic Sans MS");
  const lines: Array<[string, string]> = [
    ["Launch date: Nov 14", "#111827"],
    ["Owner: Priya Nair", "#111827"],
    ["Risk: SSO integration", "#b91c1c"],
    ["Next review: Monday standup", "#111827"],
  ];
  lines.forEach(([s, color], i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(110, 300 + i * 150 - 20, 12, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, s, 150, 300 + i * 150, 64, color, "normal", "Comic Sans MS");
  });
  return c.toBuffer("image/png");
}

function receipt(): Buffer {
  const { c, ctx } = canvas(700, 1100, "#fffdf7");
  const mono = "Consolas";
  text(ctx, "CORNER BISTRO", 150, 110, 56, "#111827", "bold", mono);
  text(ctx, "12 Harbour Street", 205, 165, 30, "#374151", "normal", mono);
  text(ctx, "2026-10-03  13:42", 190, 215, 30, "#374151", "normal", mono);
  const items: Array<[string, string]> = [
    ["Soup of the day", "7.50"],
    ["Grilled salmon", "21.00"],
    ["Sparkling water", "3.80"],
    ["Lemon tart", "6.50"],
    ["Service", "5.00"],
  ];
  items.forEach(([name, price], i) => {
    text(ctx, name, 60, 330 + i * 70, 34, "#111827", "normal", mono);
    text(ctx, price, 520, 330 + i * 70, 34, "#111827", "normal", mono);
  });
  ctx.strokeStyle = "#111827";
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(60, 700);
  ctx.lineTo(640, 700);
  ctx.stroke();
  text(ctx, "TOTAL", 60, 780, 48, "#111827", "bold", mono);
  text(ctx, "$43.80", 470, 780, 48, "#111827", "bold", mono);
  text(ctx, "Paid by card ****4417", 60, 870, 30, "#374151", "normal", mono);
  text(ctx, "Thank you!", 230, 980, 40, "#111827", "normal", mono);
  return c.toBuffer("image/png");
}

function signupsChart(): Buffer {
  const { c, ctx } = canvas(1400, 800);
  text(ctx, "Weekly sign-ups, 2026", 60, 80, 44, "#111827", "bold");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const values = [420, 460, 530, 610, 820, 1240, 990, 870, 760, 700, 650, 600];
  const x0 = 120,
    y0 = 700,
    w = 1200,
    h = 520;
  ctx.strokeStyle = "#9ca3af";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, y0 - h);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + w, y0);
  ctx.stroke();
  const pt = (i: number) => [x0 + 40 + (i * (w - 80)) / 11, y0 - (values[i]! / 1400) * h] as const;
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 6;
  ctx.beginPath();
  values.forEach((_, i) => (i ? ctx.lineTo(...pt(i)) : ctx.moveTo(...pt(i))));
  ctx.stroke();
  months.forEach((m, i) => text(ctx, m, pt(i)[0] - 22, y0 + 40, 26, "#374151"));
  const [px, py] = pt(5);
  ctx.fillStyle = "#dc2626";
  ctx.beginPath();
  ctx.arc(px, py, 12, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, "Peak: 1,240 (June)", px + 24, py - 10, 32, "#dc2626", "bold");
  return c.toBuffer("image/png");
}

// ---------- PDF: the quarterly report (page 2 is a picture only) ----------
async function report(file: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = (title: string, paragraphs: string[]) => {
    const p = pdf.addPage([595, 842]);
    p.drawText(title, { x: 50, y: 770, size: 20, font: bold, color: rgb(0.07, 0.09, 0.15) });
    let y = 730;
    for (const para of paragraphs) {
      const words = para.split(" ");
      let line = "";
      for (const w of words) {
        if (font.widthOfTextAtSize(`${line} ${w}`, 12) > 495) {
          p.drawText(line.trim(), { x: 50, y, size: 12, font });
          y -= 18;
          line = "";
        }
        line += ` ${w}`;
      }
      p.drawText(line.trim(), { x: 50, y, size: 12, font });
      y -= 30;
    }
  };
  page("Kestrel Labs: Q3 2026 Report", [
    "Summary. Revenue reached $4.2 million in the third quarter, up 18% from the second quarter. Customer churn fell to 3.1%, the lowest since the company was founded.",
    "Headcount grew to 57 people. The Beacon analytics product launched in August and signed 40 paying customers by the end of September.",
    "Gross margin held steady at 71%. Operating costs rose mainly because of hiring in engineering and support.",
  ]);
  const chart = await pdf.embedPng(revenueChart());
  const p2 = pdf.addPage([595, 842]);
  p2.drawImage(chart, { x: 30, y: 260, width: 535, height: 357 });
  page("Outlook", [
    "The revenue target for the fourth quarter is $5.0 million.",
    "We will open a second office, in Lisbon, in January 2027, and plan to hire eight engineers there in the first half of the year.",
    "The board approved a budget of $300,000 for the Beacon marketing campaign.",
  ]);
  writeFileSync(file, await pdf.save());
}

// ---------- speech (Windows text-to-speech) ----------
function speak(textToSay: string, wav: string) {
  if (process.platform !== "win32") throw new Error("Audio and video fixtures are built with Windows text-to-speech");
  const script = [
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$s.Rate = -1",
    `$s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}')`,
    `$s.Speak('${textToSay.replace(/'/g, "''")}')`,
    "$s.Dispose()",
  ].join("; ");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "inherit" });
}
const run = (args: string[]) => execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });

const STANDUP =
  "Daily stand-up for the platform team, Wednesday. Marco finished the payment migration yesterday. " +
  "The main blocker is that the staging database has run out of disk space. " +
  "Aisha will pair with Marco on the retry logic this afternoon. " +
  "The customer demo has moved to Friday at three p.m.";

// The video: two slides. The first part's speech fills the first minute (segment 0 to 60 s);
// the facilities facts are spoken after 62 s, so they land in the second segment.
// The guest Wi-Fi name is only on screen, never spoken.
const VIDEO_PART1 =
  "Welcome to your first week at Kestrel Labs. This short video covers security and the facilities. " +
  "First, security. Always lock your screen when you leave your desk, even for a minute. " +
  "If an email looks suspicious, do not click any links. Forward it to the security team instead, and they will check it for you. " +
  "Never share your password with anyone, including the IT team, who will never ask for it. " +
  "Visitors must sign in at reception and wear a visitor sticker while they are in the building. " +
  "If you see someone without a badge or a sticker, politely ask whether you can help them find their way. " +
  "Keep printed documents with customer data in the locked cabinets, and shred them when you no longer need them.";
const VIDEO_PART2 =
  "Now, the facilities. The help desk is on extension two two one zero. " +
  "Lunch is catered every Friday in the kitchen on the third floor. Bike storage is in the basement, next to the showers.";

async function video(file: string) {
  const dir = path.join(tmpdir(), `mrag-fixtures-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  try {
    const slide = (title: string, lines: string[], name: string) => {
      const { c, ctx } = canvas(1280, 720, "#0f172a");
      text(ctx, title, 80, 160, 72, "#ffffff", "bold");
      lines.forEach((l, i) => text(ctx, l, 80, 300 + i * 90, 48, "#cbd5e1"));
      const p = path.join(dir, name);
      writeFileSync(p, c.toBuffer("image/png"));
      return p;
    };
    const s1 = slide("Welcome to Kestrel Labs", ["Security basics", "Guest Wi-Fi network: KESTREL-GUEST", "Lock your screen, report phishing"], "s1.png");
    const s2 = slide("Facilities", ["Help desk", "Catered lunch", "Bike storage"], "s2.png");
    const a1 = path.join(dir, "a1.wav");
    const a2 = path.join(dir, "a2.wav");
    speak(VIDEO_PART1, a1);
    speak(VIDEO_PART2, a2);
    // Part 1 padded (or trimmed) to 62 s, then part 2.
    const audio = path.join(dir, "audio.wav");
    run(["-i", a1, "-i", a2, "-filter_complex", "[0:a]apad=whole_dur=62,atrim=0:62[a];[a][1:a]concat=n=2:v=0:a=1[out]", "-map", "[out]", "-ar", "22050", "-ac", "1", audio]);
    run([
      "-loop", "1", "-framerate", "5", "-t", "62", "-i", s1,
      "-loop", "1", "-framerate", "5", "-i", s2,
      "-i", audio,
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0,scale=640:360,format=yuv420p[v]",
      "-map", "[v]", "-map", "2:a", "-shortest",
      "-c:v", "libx264", "-preset", "veryslow", "-crf", "30", "-tune", "stillimage",
      "-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart", file,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await make("handbook.md", (f) => writeFileSync(f, HANDBOOK));
await make("q3-report.pdf", report);
await make("whiteboard.png", (f) => writeFileSync(f, whiteboard()));
await make("receipt.png", (f) => writeFileSync(f, receipt()));
await make("signups.png", (f) => writeFileSync(f, signupsChart()));
// A phone-photo-like copy of the receipt (cropped, tilted, smaller) to attach to a question; it is never uploaded.
await make("receipt-photo.jpg", async (f) => {
  await sharp(receipt()).extract({ left: 20, top: 40, width: 660, height: 900 }).rotate(4, { background: "#e5e7eb" }).resize(480).jpeg({ quality: 70 }).toFile(f);
});
await make("standup.m4a", (f) => {
  const wav = path.join(tmpdir(), `mrag-standup-${process.pid}.wav`);
  speak(STANDUP, wav);
  run(["-i", wav, "-ac", "1", "-c:a", "aac", "-b:a", "48k", f]);
  rmSync(wav, { force: true });
});
await make("onboarding.mp4", video);
