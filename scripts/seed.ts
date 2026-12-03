import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { connectDb, disconnectDb, ensureIndexes } from '../src/db.js';
import { Photographer } from '../src/models/Photographer.js';
import { Event } from '../src/models/Event.js';
import { Photo } from '../src/models/Photo.js';
import { hashPassword } from '../src/auth/password.js';
import { createStorageService } from '../src/storage/index.js';
import { processUploadedPhoto } from '../src/storage/imageProc.js';

async function generateEventArt(params: {
  title: string;
  subtitle: string;
  palette: [string, string, string];
  accent: string;
  frameNum: number;
}): Promise<Buffer> {
  const [c1, c2, c3] = params.palette;
  const svg = `
  <svg width="1200" height="800" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="60%" stop-color="${c2}" />
        <stop offset="100%" stop-color="${c3}" />
      </linearGradient>
    </defs>
    <rect width="1200" height="800" fill="url(#bg)" />
    <circle cx="${260 + params.frameNum * 120}" cy="240" r="145" fill="${params.accent}" opacity="0.22" />
    <circle cx="${880 - params.frameNum * 80}" cy="520" r="210" fill="#ffffff" opacity="0.10" />
    <rect x="64" y="64" width="1072" height="672" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="2" />
    <text x="108" y="340" font-family="Georgia, serif" font-size="58" fill="#ffffff" font-weight="bold">${params.title}</text>
    <text x="108" y="405" font-family="sans-serif" font-size="28" fill="rgba(255,255,255,0.88)">${params.subtitle}</text>
    <text x="108" y="675" font-family="monospace" font-size="22" fill="rgba(255,255,255,0.75)">HIGH-RESOLUTION ORIGINAL · FRAME #00${params.frameNum}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

export async function seedDatabase(clean = false) {
  const config = loadConfig();
  await connectDb(config.mongodbUri);
  await ensureIndexes();
  const storage = createStorageService(config);

  if (clean) {
    await Promise.all([
      Photographer.deleteMany({}),
      Event.deleteMany({}),
      Photo.deleteMany({}),
    ]);
  }

  let asha = await Photographer.findOne({ email: 'asha@celebrare.in' });
  if (!asha) {
    asha = await Photographer.create({
      email: 'asha@celebrare.in',
      passwordHash: hashPassword('celebrare123'),
      name: 'Asha Mehta',
      studioName: 'Asha Studio',
      upiId: 'asha@okhdfc',
      bankName: 'HDFC',
      bankSenders: ['alerts@hdfcbank.net'],
      inboundAlias: `asha@${config.inboundAliasDomain}`,
    });
  }

  let ravi = await Photographer.findOne({ email: 'ravi@celebrare.in' });
  if (!ravi) {
    ravi = await Photographer.create({
      email: 'ravi@celebrare.in',
      passwordHash: hashPassword('celebrare123'),
      name: 'Ravi Kulkarni',
      studioName: 'Ravi Photography',
      upiId: 'ravi@oksbi',
      bankName: 'SBI',
      bankSenders: ['alerts@sbi.co.in', 'alerts@hdfcbank.net'],
      inboundAlias: `ravi@${config.inboundAliasDomain}`,
    });
  }

  const seedEvents = [
    {
      photographer: asha,
      title: 'Navratri Garba Night 2026',
      slug: 'navratri-garba-2026',
      date: '2026-12-03',
      location: 'GMDC Ground, Ahmedabad',
      description: 'Traditional garba portraits, stage dance sequences, and candid family captures.',
      defaultPricePaise: 10000,
      palette: ['#7C2D12', '#B45309', '#451A03'] as [string, string, string],
      accent: '#FDE68A',
      photos: ['Dandiya Circle Portrait', 'Main Stage Aarti', 'Traditional Attire Group', 'Lantern Courtyard'],
    },
    {
      photographer: ravi,
      title: 'Coastal City Marathon 2026',
      slug: 'coastal-marathon-2026',
      date: '2026-12-03',
      location: 'Marine Drive, Mumbai',
      description: 'Sunrise start line, sea-face 21K stride shots, and medal finisher portraits.',
      defaultPricePaise: 12000,
      palette: ['#1D3557', '#2B4C7E', '#0F172A'] as [string, string, string],
      accent: '#93C5FD',
      photos: ['Sunrise Start Line', 'Marine Drive 15K Stride', 'Finish Arch Celebration', 'Finisher Medal Portrait'],
    },
  ];

  for (const item of seedEvents) {
    let ev = await Event.findOne({ slug: item.slug });
    if (!ev) {
      ev = await Event.create({
        photographerId: String(item.photographer._id),
        title: item.title,
        slug: item.slug,
        date: item.date,
        location: item.location,
        description: item.description,
        defaultPricePaise: item.defaultPricePaise,
        isPublished: true,
      });
    }

    const existingPhotos = await Photo.countDocuments({ eventId: String(ev._id) });
    if (existingPhotos === 0) {
      for (let i = 0; i < item.photos.length; i++) {
        const title = item.photos[i];
        const rawBuf = await generateEventArt({
          title,
          subtitle: `${item.title} · ${item.photographer.studioName}`,
          palette: item.palette,
          accent: item.accent,
          frameNum: i + 1,
        });
        const processed = await processUploadedPhoto(rawBuf, item.photographer.studioName.toUpperCase());
        const doc = new Photo({
          eventId: String(ev._id),
          photographerId: String(item.photographer._id),
          title,
          filename: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`,
          pricePaise: item.defaultPricePaise,
          storageKey: 'pending',
          previewKey: 'pending',
          mimeType: processed.mimeType,
          width: processed.width,
          height: processed.height,
        });
        const pid = String(doc._id);
        doc.storageKey = `originals/${ev._id}/${pid}.jpg`;
        doc.previewKey = `previews/${ev._id}/${pid}.jpg`;
        await Promise.all([
          storage.putObject(doc.storageKey, processed.originalBuffer, 'image/jpeg'),
          storage.putObject(doc.previewKey, processed.previewBuffer, 'image/jpeg'),
        ]);
        await doc.save();
      }
    }
  }

  console.log('Seeded 2 photographers (asha@celebrare.in, ravi@celebrare.in), 2 events, and 8 watermarked+original photos.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDatabase()
    .then(() => disconnectDb())
    .catch(async (err) => {
      console.error(err);
      await disconnectDb();
      process.exit(1);
    });
}

