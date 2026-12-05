
'use strict';

const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const crypto = require('crypto');
const PptxGenJS = require('pptxgenjs');
const PDFDocument = require('pdfkit');
const { PersistentMap, PersistentSet, initStorage } = require('./storage');
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_ID = String(process.env.ADMIN_CHAT_ID || '');
const GROQ_KEY = process.env.GROQ_API_KEY;
const CHANNEL = process.env.TELEGRAM_CHANNEL_ID || '@shoh_voley';
const CHANNEL_URL = 'https://t.me/shoh_voley';
const HUMO_CARD = process.env.HUMO_CARD_NUMBER || '';
const UZCARD_CARD = process.env.UZCARD_CARD_NUMBER || '';
const CARD_HOLDER = process.env.CARD_HOLDER_NAME || 'Shohjahon O‘rozov';
const PORT = Number(process.env.PORT || 10000);
const BASE_URL = (process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');

if (!TOKEN) throw new Error('TELEGRAM_BOT_TOKEN Render Environment’da yo‘q');
if (!ADMIN_ID) throw new Error('ADMIN_CHAT_ID Render Environment’da yo‘q');
if (!GROQ_KEY) throw new Error('GROQ_API_KEY Render Environment’da yo‘q');

const bot = new TelegramBot(TOKEN, { polling: false });
const app = express();
app.use(express.json({ limit: '2mb' }));

const PRICES = {
  '💻 Dasturlash': 20000,
  '🤖 AI savol-javob': 5000,
  '🎨 Rasm dizayni': 5000,
  '📢 Reklama': 10000,
  '📝 Referat': 5000,
  '📚 Mustaqil ish': 5000
};

const SLIDE_PRICE = 5000;
const sessions = new PersistentMap('sessions');
const payments = new PersistentMap('payments');
const orders = new PersistentMap('orders');
const referrals = new PersistentMap('referrals');
const referralCounts = new PersistentMap('referralCounts');
const bonusCredits = new PersistentMap('bonusCredits');
const rewarded = new PersistentSet('rewarded');
const freeUses = new PersistentMap('freeUses');
const seenUpdates = new PersistentSet('seenUpdates');
const money = n => `${Number(n).toLocaleString('en-US')} so‘m`;
const isAdmin = id => String(id) === ADMIN_ID;

function mainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        ['🎓 Slayd tayyorlash', '📝 Referat'],
        ['📚 Mustaqil ish', '💻 Dasturlash'],
        ['🤖 AI savol-javob', '🎨 Rasm dizayni'],
        ['📢 Reklama', '👤 Mening kabinetim'],
        ['🎁 Do‘st taklif qilish', '🆘 Yordam']
      ],
      resize_keyboard: true
    }
  };
}

async function subscribed(userId) {
  try {
    const member = await bot.getChatMember(CHANNEL, userId);
    return ['creator', 'administrator', 'member'].includes(member.status) ||
      (member.status === 'restricted' && member.is_member === true);
  } catch (err) {
    console.error('Kanal obunasi tekshirilmadi:', err.message);
    return false;
  }
}

async function requireAccess(userId) {
  if (isAdmin(userId)) return true;
  if (await subscribed(userId)) return true;

  await bot.sendMessage(
    userId,
    '🔒 Bot xizmatlaridan foydalanish uchun kanalimizga obuna bo‘ling.',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📢 Kanalga obuna bo‘lish', url: CHANNEL_URL }],
          [{ text: '✅ Obunani tekshirish', callback_data: 'check_subscription' }]
        ]
      }
    }
  );
  return false;
}

async function askAI(prompt, systemPrompt) {
  const response = await fetch(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_KEY}`
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [
          {
            role: 'system',
            content: systemPrompt ||
              'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida aniq, tabiiy va foydali javob ber.'
          },
          { role: 'user', content: prompt }
        ],
        temperature: 0.65,
        max_completion_tokens: 5000
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error?.message || `AI xizmati HTTP ${response.status}`);
  }

  const answer = data.choices?.[0]?.message?.content;
  if (!answer) throw new Error('AI javobi bo‘sh qaytdi');

  return answer;
}
function freeUseKey(userId, service) {
  return `${userId}:${service}`;
}

function getFreeUses(userId, service) {
  return Number(freeUses.get(freeUseKey(userId, service)) || 0);
}

function setFreeUses(userId, service, count) {
  freeUses.set(freeUseKey(userId, service), Number(count));
}

function freeLimit(service) {
  if (service === '💻 Dasturlash') return 0;
  return 2;
}

async function startPayment(userId, service, details = {}) {
  const isSlide = service === '🎓 Slayd tayyorlash';
  const count = isSlide ? Number(details.count) : 1;

  if (isSlide && (!Number.isInteger(count) || count < 1 || count > 100)) {
    throw new Error('Slayd soni noto‘g‘ri');
  }

  if (!isSlide && !Object.prototype.hasOwnProperty.call(PRICES, service)) {
    throw new Error('Xizmat topilmadi');
  }

  const used = getFreeUses(userId, service);
  const limit = freeLimit(service);

  const freeUnits = isSlide
    ? Math.min(Math.max(0, limit - used), count)
    : (used < limit ? 1 : 0);

  const availableBonus = Number(bonusCredits.get(String(userId)) || 0);
  const bonusUsed =
    service !== '💻 Dasturlash' &&
    freeUnits === 0 &&
    availableBonus > 0;

  const billableUnits = isSlide
    ? count - freeUnits
    : (freeUnits > 0 || bonusUsed ? 0 : 1);

  const amount = isSlide
    ? billableUnits * SLIDE_PRICE
    : (billableUnits === 0 ? 0 : PRICES[service]);

  const paymentDetails = {
    ...details,
    count: isSlide ? count : undefined,
    freeUnits,
    bonusUsed
  };

  if (amount === 0) {
    sessions.set(userId, {
      mode: 'task',
      service,
      amount: 0,
      count: isSlide ? count : undefined,
      freeUnits,
      bonusUsed,
      prompt: isSlide ? details.topic : undefined
    });

    await bot.sendMessage(
      userId,
      isSlide
        ? `✅ ${count} ta slayd buyurtmangiz qabul qilindi. Tayyorlashni boshlash uchun kuting.`
        : `🎁 ${service} xizmati bepul. Endi topshiriq mavzusi va talablarini yuboring.`
    );
    return;
  }

  payments.set(userId, {
    service,
    details: paymentDetails,
    amount,
    freeUnits,
    bonusUsed,
    status: 'choose_method'
  });

  await bot.sendMessage(
    userId,
    `🧾 Xizmat: ${service}\n` +
    (isSlide ? `Slaydlar: ${count} ta\nBepul slaydlar: ${freeUnits} ta\n` : '') +
    (bonusUsed ? '🎁 Bonus ishlatiladi\n' : '') +
    `To‘lov summasi: ${money(amount)}\n\nTo‘lov turini tanlang:`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💳 HUMO', callback_data: 'pay_humo' }],
          [{ text: '💳 UZCARD', callback_data: 'pay_uzcard' }],
          [{ text: '❌ Bekor qilish', callback_data: 'pay_cancel' }]
        ]
      }
    }
  );
}

async function generateSlides(userId, topic, count) {
  await bot.sendMessage(
    userId,
    '⏳ Professional dizayndagi slaydlaringiz tayyorlanmoqda...'
  );

  try {
    const slideCount = Math.max(1, Math.min(100, Number(count) || 5));

    const raw = await askAI(
      `Mavzu: ${topic}

Aynan ${slideCount} ta slayd uchun mazmun tayyorla.
Faqat quyidagi JSON formatida javob ber:

{
  "title": "Taqdimot nomi",
  "slides": [
    {
      "heading": "Slayd sarlavhasi",
      "bullets": [
        "Birinchi muhim fikr",
        "Ikkinchi muhim fikr",
        "Uchinchi muhim fikr"
      ],
      "notes": "Qisqa qo‘shimcha izoh"
    }
  ]
}

Talablar:
- O‘zbek tilida yoz.
- Har bir slaydda 3-5 ta mazmunli fikr bo‘lsin.
- Fikrlar qisqa, tushunarli va mazmunli bo‘lsin.
- Takroriy ma'lumot bermagin.
- Mavzuga mos misollar keltir.
- Uydirma statistika va manbalar yozma.
- Faqat JSON qaytar.`,
      'Sen professional prezentatsiya muallifisan. Faqat to‘g‘ri JSON qaytar.'
    );

    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');

    if (first === -1 || last === -1) {
      throw new Error('AI javobidan JSON topilmadi.');
    }

    const parsed = JSON.parse(cleaned.slice(first, last + 1));

    if (!Array.isArray(parsed.slides) || !parsed.slides.length) {
      throw new Error('Slaydlar mazmuni topilmadi.');
    }

    const slides = parsed.slides.slice(0, slideCount);

    while (slides.length < slideCount) {
      slides.push({
        heading: `Qo‘shimcha ma’lumot ${slides.length + 1}`,
        bullets: ['Mavzu bo‘yicha qo‘shimcha ma’lumot.'],
        notes: ''
      });
    }

    // MAVZUGA MOS RANGLAR
    const t = String(topic).toLowerCase();

    let theme = {
      main: '17365D',
      accent: '367BF5',
      light: 'EAF2FF',
      background: 'F5F8FC',
      text: '263238'
    };

    if (/biznes|iqtisod|moliya|pul/.test(t)) {
      theme = {
        main: '123B32',
        accent: '16A085',
        light: 'E5F5EF',
        background: 'F5FAF7',
        text: '263B35'
      };
    } else if (/texnolog|kompyuter|dastur|sun'iy intellekt|ai/.test(t)) {
      theme = {
        main: '29245C',
        accent: '7958E8',
        light: 'F0ECFF',
        background: 'F8F7FF',
        text: '29263D'
      };
    } else if (/tarix|adabiyot|san'at/.test(t)) {
      theme = {
        main: '713B25',
        accent: 'D58B42',
        light: 'FFF1E2',
        background: 'FFFAF5',
        text: '49362B'
      };
    } else if (/tabiat|biolog|ekolog/.test(t)) {
      theme = {
        main: '205B3B',
        accent: '42A66A',
        light: 'E8F6ED',
        background: 'F6FBF7',
        text: '294536'
      };
    }

    // POWERPOINT
    const pptx = new PptxGenJS();

    pptx.layout = 'LAYOUT_WIDE';
    pptx.author = 'Shohjahon Digital Studio';
    pptx.subject = topic;
    pptx.title = parsed.title || topic;
    pptx.company = 'Shohjahon Digital Studio';

    pptx.theme = {
      headFontFace: 'Aptos Display',
      bodyFontFace: 'Aptos',
      lang: 'uz-UZ'
    };

    const W = 13.333;
    const H = 7.5;

    // 1-SLAYD: MUQOVA
    const cover = pptx.addSlide();
    cover.background = { color: theme.main };

    cover.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.3,
      h: H,
      line: { color: theme.accent, transparency: 100 },
      fill: { color: theme.accent }
    });

    cover.addShape(pptx.ShapeType.ellipse, {
      x: 9.3,
      y: -1.2,
      w: 5,
      h: 5,
      line: { color: theme.accent, transparency: 100 },
      fill: { color: theme.accent, transparency: 35 }
    });

    cover.addShape(pptx.ShapeType.ellipse, {
      x: 10.5,
      y: 4.7,
      w: 3.5,
      h: 3.5,
      line: { color: theme.accent, transparency: 100 },
      fill: { color: theme.accent, transparency: 55 }
    });

    cover.addText('SHOHJAHON DIGITAL STUDIO', {
      x: 0.9,
      y: 0.8,
      w: 8,
      h: 0.4,
      fontSize: 15,
      bold: true,
      charSpacing: 2,
      color: 'FFFFFF',
      margin: 0
    });

    cover.addShape(pptx.ShapeType.line, {
      x: 0.9,
      y: 1.5,
      w: 2.2,
      h: 0,
      line: { color: theme.accent, width: 4 }
    });

    cover.addText(String(parsed.title || topic), {
      x: 0.9,
      y: 2.2,
      w: 10.8,
      h: 2.1,
      fontSize: 34,
      bold: true,
      color: 'FFFFFF',
      breakLine: false,
      valign: 'mid',
      margin: 0.05,
      fit: 'shrink'
    });

    cover.addText('PROFESSIONAL TAQDIMOT', {
      x: 0.95,
      y: 5.1,
      w: 6,
      h: 0.4,
      fontSize: 16,
      bold: true,
      color: theme.accent,
      margin: 0
    });

    cover.addText(`${slideCount} ta slayd`, {
      x: 0.95,
      y: 5.65,
      w: 4,
      h: 0.3,
      fontSize: 12,
      color: 'FFFFFF',
      margin: 0
    });

    // MAZMUN SLAYDLARI
    slides.forEach((item, index) => {
      const slide = pptx.addSlide();

      slide.background = { color: theme.background };

      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: W,
        h: 0.14,
        line: { color: theme.accent, transparency: 100 },
        fill: { color: theme.accent }
      });

      slide.addText(String(item.heading || `Slayd ${index + 1}`), {
        x: 0.65,
        y: 0.55,
        w: 10.8,
        h: 0.85,
        fontSize: 27,
        bold: true,
        color: theme.main,
        margin: 0.04,
        fit: 'shrink',
        valign: 'mid'
      });

      slide.addShape(pptx.ShapeType.ellipse, {
        x: 11.85,
        y: 0.5,
        w: 0.8,
        h: 0.8,
        line: { color: theme.light, transparency: 100 },
        fill: { color: theme.light }
      });

      slide.addText(String(index + 1).padStart(2, '0'), {
        x: 11.85,
        y: 0.75,
        w: 0.8,
        h: 0.2,
        fontSize: 15,
        bold: true,
        color: theme.main,
        align: 'center',
        margin: 0
      });

      slide.addShape(pptx.ShapeType.line, {
        x: 0.65,
        y: 1.55,
        w: 12,
        h: 0,
        line: { color: theme.accent, width: 2 }
      });

      const bullets = Array.isArray(item.bullets)
        ? item.bullets.slice(0, 6).map(v => String(v))
        : [];

      const content = bullets.length
        ? bullets
        : [String(item.notes || 'Mavzu bo‘yicha ma’lumot')];

      const columns = content.length > 3 ? 2 : 1;
      const rows = Math.ceil(content.length / columns);
      const gapX = 0.25;
      const gapY = 0.22;
      const startX = 0.65;
      const startY = 1.9;
      const totalW = 12;
      const totalH = 4.65;

      const cardW = columns === 1
        ? totalW
        : (totalW - gapX) / 2;

      const cardH = Math.min(
        1.35,
        (totalH - gapY * (rows - 1)) / rows
      );

      content.forEach((value, i) => {
        const col = i % columns;
        const row = Math.floor(i / columns);
        const x = startX + col * (cardW + gapX);
        const y = startY + row * (cardH + gapY);

        slide.addShape(pptx.ShapeType.roundRect, {
          x,
          y,
          w: cardW,
          h: cardH,
          rectRadius: 0.08,
          line: { color: theme.light, transparency: 100 },
          fill: { color: 'FFFFFF' },
          shadow: {
            type: 'outer',
            color: 'AAB4C3',
            blur: 2,
            angle: 45,
            distance: 1,
            opacity: 0.12
          }
        });

        slide.addShape(pptx.ShapeType.rect, {
          x: x + 0.16,
          y: y + 0.2,
          w: 0.07,
          h: cardH - 0.4,
          line: { color: theme.accent, transparency: 100 },
          fill: { color: theme.accent }
        });

        slide.addText(value, {
          x: x + 0.38,
          y: y + 0.13,
          w: cardW - 0.58,
          h: cardH - 0.26,
          fontSize: columns === 1 ? 20 : 17,
          color: theme.text,
          margin: 0.06,
          valign: 'mid',
          fit: 'shrink'
        });
      });

      if (item.notes && bullets.length) {
        slide.addText(String(item.notes), {
          x: 0.7,
          y: 6.65,
          w: 11.8,
          h: 0.3,
          fontSize: 10,
          italic: true,
          color: '687386',
          margin: 0.02,
          fit: 'shrink'
        });
      }

      slide.addText('SHOHJAHON DIGITAL STUDIO', {
        x: 0.65,
        y: 7.08,
        w: 5,
        h: 0.2,
        fontSize: 8,
        bold: true,
        color: theme.main,
        charSpacing: 1,
        margin: 0
      });

      slide.addText(`${index + 1} / ${slides.length}`, {
        x: 11.5,
        y: 7.08,
        w: 1.1,
        h: 0.2,
        fontSize: 9,
        color: '777777',
        align: 'right',
        margin: 0
      });
    });

    const pptxBuffer = await pptx.write({
      outputType: 'nodebuffer'
    });

    // PDF YARATISH
    const pdfBuffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 48,
        bufferPages: true
      });

      const chunks = [];

      doc.on('data', chunk => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      slides.forEach((item, index) => {
        if (index > 0) doc.addPage();

        doc.rect(0, 0, doc.page.width, 12)
          .fill(`#${theme.accent}`);

        doc.moveDown(1.5);

        doc.font('Helvetica-Bold')
          .fontSize(21)
          .fillColor(`#${theme.main}`)
          .text(String(item.heading || `Slayd ${index + 1}`));

        doc.moveDown(0.5);

        doc.moveTo(48, doc.y)
          .lineTo(doc.page.width - 48, doc.y)
          .lineWidth(2)
          .stroke(`#${theme.accent}`);

        doc.moveDown(1);

        const bullets = Array.isArray(item.bullets)
          ? item.bullets
          : [];

        bullets.forEach((bullet, bulletIndex) => {
          doc.font('Helvetica')
            .fontSize(13)
            .fillColor(`#${theme.text}`)
            .text(`${bulletIndex + 1}. ${String(bullet)}`, {
              width: doc.page.width - 110,
              indent: 8,
              paragraphGap: 12,
              lineGap: 4
            });

          doc.moveDown(0.4);
        });

        if (item.notes) {
          doc.moveDown(0.7);
          doc.font('Helvetica-Oblique')
            .fontSize(10)
            .fillColor('#687386')
            .text(String(item.notes), {
              width: doc.page.width - 100
            });
        }

        doc.font('Helvetica')
          .fontSize(9)
          .fillColor('#777777')
          .text(
            `SHOHJAHON DIGITAL STUDIO     ${index + 1} / ${slides.length}`,
            48,
            doc.page.height - 45,
            {
              width: doc.page.width - 96,
              align: 'center'
            }
          );
      });

      doc.end();
    });

    // FAYLLARNI YUBORISH
    await bot.sendDocument(
      userId,
      pptxBuffer,
      {
        caption: '🎓 Professional PowerPoint taqdimotingiz tayyor!'
      },
      {
        filename: 'Shohjahon_Digital_Studio_Slaydlar.pptx',
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      }
    );

    await bot.sendDocument(
      userId,
      pdfBuffer,
      {
        caption: '📄 Taqdimotingizning PDF varianti tayyor!'
      },
      {
        filename: 'Shohjahon_Digital_Studio_Slaydlar.pdf',
        contentType: 'application/pdf'
      }
    );

  } catch (error) {
    console.error('Slayd tayyorlash xatosi:', error);

    await bot.sendMessage(
      userId,
      `❌ Slayd tayyorlashda xatolik:\n${error.message}\n\nQayta urinib ko‘ring.`
    );
  }
}


async function createServiceResult(userId, service, prompt, slideCount) {
  if (service === '🎓 Slayd tayyorlash') {
    return generateSlides(userId, prompt, slideCount);
  }

  const systems = {
    '📝 Referat': 'Referat yoz: mavzu, reja, kirish, asosiy bo‘limlar, xulosa va foydalanilgan adabiyotlar. Manbalarni uydirma qilma; tekshirilmagan ma’lumotni aniq belgilab qo‘y.',
    '📚 Mustaqil ish': 'Mustaqil ish tayyorla: mavzu, maqsad, reja, nazariy qism, misollar, xulosa va manbalar. Tabiiy, tushunarli o‘zbek tilida yoz.',
    '🤖 AI savol-javob': 'Savolga aniq, tushunarli javob ber. Kerak bo‘lsa misol va bosqichlarni ko‘rsat.',
    '💻 Dasturlash': 'Dasturlash topshirig‘ini yech. Ishlaydigan kod, tushuntirish va ishga tushirish qadamlarini ber.',
    '🎨 Rasm dizayni': 'Rasm uchun professional dizayn g‘oyasi, kompozitsiya, ranglar, shriftlar va tayyor prompt yoz. Eslatma: hozir bot rasm faylini bevosita yaratmaydi.',
    '📢 Reklama': 'Reklama uchun 3 xil sarlavha, qisqa matn, chaqiriq (CTA) va mos hashtaglar tayyorla.'
  };

  const answer = await askAI(
    prompt,
    systems[service] || 'Topshiriqni bajaring.'
  );

  for (let i = 0; i < answer.length; i += 3900) {
    await bot.sendMessage(userId, answer.slice(i, i + 3900));
  }
}

async function addReferral(newUserId, inviterId) {
  if (!inviterId || inviterId === newUserId || referrals.has(newUserId)) {
    return;
  }

  referrals.set(newUserId, inviterId);

  const total = (referralCounts.get(inviterId) || 0) + 1;
  referralCounts.set(inviterId, total);

  if (total >= 3 && !rewarded.has(inviterId)) {
    rewarded.add(inviterId);
    bonusCredits.set(
      inviterId,
      (bonusCredits.get(inviterId) || 0) + 4
    );

    await bot.sendMessage(
      inviterId,
      '🎉 3 ta do‘st taklif qildingiz! Sizga 3 ta bepul xizmat imkoniyati va 1 ta qo‘shimcha bonus berildi.'
    );
  }
}
async function processTask(userId, session, text = '') {
  const taskText = session.prompt || text;

  if (!taskText.trim()) {
    await bot.sendMessage(
      userId,
      'Topshiriq mavzusi va talablarini matn ko‘rinishida yuboring.'
    );
    return;
  }

  const orderId = `${userId}_${Date.now()}`;

  const order = {
    id: orderId,
    userId,
    service: session.service,
    status: 'processing',
    amount: session.amount,
    createdAt: new Date().toISOString()
  };

  orders.set(orderId, order);

  await bot.sendMessage(
    userId,
    '⏳ Topshiriqingiz tayyorlanmoqda...'
  );

  try {
    await createServiceResult(
      userId,
      session.service,
      taskText,
      session.count
    );

    order.status = 'completed';
    orders.set(orderId, order);

    if (session.freeUnits > 0) {
      setFreeUses(
        userId,
        session.service,
        getFreeUses(userId, session.service) + session.freeUnits
      );
    }

    if (session.bonusUsed) {
      const currentBonus = Number(
        bonusCredits.get(String(userId)) || 0
      );

      bonusCredits.set(
        String(userId),
        Math.max(0, currentBonus - 1)
      );
    }

    sessions.delete(userId);

    await bot.sendMessage(
      userId,
      '✅ Xizmatingiz tayyor! Natijani tekshirib chiqing.',
      mainKeyboard()
    );

  } catch (err) {
    console.error('Topshiriq bajarish xatosi:', err);

    order.status = 'error';
    orders.set(orderId, order);

    await bot.sendMessage(
      userId,
      '❌ Topshiriqni tayyorlashda xatolik yuz berdi. Bepul imkoniyatingiz sarflanmadi.'
    );
  }
}
bot.onText(/\/start(?:\s+(\d+))?/, async (msg, match) => {
  const userId = msg.chat.id;

  try {
    if (!await requireAccess(userId)) return;

    if (match?.[1]) {
      await addReferral(userId, Number(match[1]));
    }

    sessions.delete(userId);

    await bot.sendMessage(
      userId,
      'Assalomu alaykum! Shohjahon Digital Studio botiga xush kelibsiz. Xizmatni tanlang:',
      mainKeyboard()
    );

    if (isAdmin(userId)) {
      await bot.sendMessage(userId, '🛠 Admin panel', {
        reply_markup: {
          inline_keyboard: [
            [{ text: '📊 Statistika', callback_data: 'admin_stats' }],
            [{ text: '📦 Oxirgi buyurtmalar', callback_data: 'admin_orders' }]
          ]
        }
      });
    }
  } catch (err) {
    console.error('/start xatosi:', err);
  }
});

bot.on('callback_query', async query => {
  const userId = query.from.id;
  const data = query.data || '';

  try {
    if (data === 'check_subscription') {
      const ok = await subscribed(userId);

      await bot.answerCallbackQuery(query.id, {
        text: ok ? 'Obuna tasdiqlandi!' : 'Avval kanalga obuna bo‘ling.',
        show_alert: !ok
      });

      if (ok) {
        await bot.sendMessage(
          userId,
          '✅ Obuna tasdiqlandi. Xizmatni tanlang:',
          mainKeyboard()
        );
      }
      return;
    }

    if (data === 'pay_cancel') {
      payments.delete(userId);

      await bot.answerCallbackQuery(query.id, {
        text: 'To‘lov bekor qilindi'
      });

      await bot.sendMessage(
        userId,
        'Buyurtma bekor qilindi.',
        mainKeyboard()
      );
      return;
    }

    if (data === 'admin_stats' || data === 'admin_orders') {
      if (!isAdmin(userId)) {
        return bot.answerCallbackQuery(query.id, {
          text: 'Ruxsat yo‘q'
        });
      }

      if (data === 'admin_stats') {
        await bot.sendMessage(
          userId,
          `📊 Buyurtmalar: ${orders.size}\nTo‘lov jarayonlari: ${payments.size}\nTaklif qilingan do‘stlar: ${[...referralCounts.values()].reduce((a, b) => a + b, 0)}`
        );
      } else {
        const recent = [...orders.values()].slice(-15);

        await bot.sendMessage(
          userId,
          recent.length
            ? recent.map(o => `#${o.id}\n${o.service}\nHolat: ${o.status}\nUser: ${o.userId}`).join('\n\n')
            : 'Hozircha buyurtmalar yo‘q.'
        );
      }

      await bot.answerCallbackQuery(query.id);
      return;
    }

    if (data.startsWith('approve:') || data.startsWith('reject:')) {
      if (!isAdmin(userId)) {
        return bot.answerCallbackQuery(query.id, {
          text: 'Faqat admin uchun'
        });
      }

      const [action, userPart] = data.split(':');
      const customerId = Number(userPart);
      const payment = payments.get(customerId);

      if (!payment || payment.status !== 'receipt_sent') {
        return bot.answerCallbackQuery(query.id, {
          text: 'Chek topilmadi yoki allaqachon ko‘rilgan'
        });
      }

    
if (action === 'approve') {
  payment.status = 'approved';
  payments.set(customerId, payment);

  const isSlide = payment.service === '🎓 Slayd tayyorlash';

  sessions.set(customerId, {
    mode: 'task',
    service: payment.service,
    amount: payment.amount,
    count: payment.details?.count,
    freeUnits: payment.freeUnits || 0,
    bonusUsed: payment.bonusUsed || false,
    prompt: isSlide ? payment.details?.topic : undefined
  });

  await bot.answerCallbackQuery(query.id, {
    text: 'To‘lov tasdiqlandi'
  });

  await bot.sendMessage(
    customerId,
    isSlide
      ? '✅ To‘lov tasdiqlandi! Slayd mavzusingiz saqlandi.'
      : '✅ To‘lov tasdiqlandi! Endi topshiriq mavzusi va talablarini matn ko‘rinishida yuboring.'
  );
} else {
  payment.status = 'waiting_receipt';
  payments.set(customerId, payment);

  await bot.answerCallbackQuery(query.id, {
    text: 'Chek rad etildi'
  });

  await bot.sendMessage(
    customerId,
    '❌ Chek tasdiqlanmadi. Iltimos, to‘g‘ri chekni qayta yuboring.'
  );
}
return;
      
    
    }

    if (data === 'pay_humo' || data === 'pay_uzcard') {
      if (!await requireAccess(userId)) {
        return bot.answerCallbackQuery(query.id);
      }

      const payment = payments.get(userId);

      if (!payment || payment.status !== 'choose_method') {
        return bot.answerCallbackQuery(query.id, {
          text: 'Buyurtma topilmadi'
        });
      }

      const card = data === 'pay_humo' ? HUMO_CARD : UZCARD_CARD;

      if (!card) {
        return bot.answerCallbackQuery(query.id, {
          text: 'Karta raqami Render sozlamalarida kiritilmagan',
          show_alert: true
        });
      }

      payment.method = data === 'pay_humo' ? 'HUMO' : 'UZCARD';
      payment.status = 'waiting_receipt';
      payments.set(userId, payment);

      await bot.answerCallbackQuery(query.id);

      await bot.sendMessage(
        userId,
        `💳 ${payment.method}\nKarta: ${card}\nKarta egasi: ${CARD_HOLDER}\nTo‘lov summasi: ${money(payment.amount)}\n\nTo‘lovni amalga oshirgach, chek rasmini yoki PDF faylini shu botga yuboring.`
      );
    }
  } catch (err) {
    console.error('Callback xatosi:', err);

    await bot.answerCallbackQuery(query.id, {
      text: 'Xatolik yuz berdi'
    }).catch(() => {});
  }
});

bot.on('message', async msg => {
  const userId = msg.chat.id;
  const text = msg.text || '';

  if (text.startsWith('/')) return;

  try {
    if (!await requireAccess(userId)) return;

    const payment = payments.get(userId);

    if (payment && payment.status === 'waiting_receipt') {
      if (!(msg.photo?.length || msg.document)) {
        await bot.sendMessage(
          userId,
          'Iltimos, to‘lov chekini rasm yoki PDF fayl shaklida yuboring.'
        );
        return;
      }

      await bot.forwardMessage(
        ADMIN_ID,
        userId,
        msg.message_id
      );

      payment.status = 'receipt_sent';
      payments.set(userId, payment);

      await bot.sendMessage(
        ADMIN_ID,
        `🧾 Yangi to‘lov cheki\nFoydalanuvchi ID: ${userId}\nXizmat: ${payment.service}\nSumma: ${money(payment.amount)}\nUsul: ${payment.method}`,
        {
          reply_markup: {
            inline_keyboard: [[
              { text: '✅ Tasdiqlash', callback_data: `approve:${userId}` },
              { text: '❌ Rad etish', callback_data: `reject:${userId}` }
            ]]
          }
        }
      );

      await bot.sendMessage(
        userId,
        '✅ Chek adminga yuborildi. Tasdiqlanishini kuting.'
      );
      return;
    }

    if (!text) return;

    if (text === '👤 Mening kabinetim') {
      await bot.sendMessage(
        userId,
        `👤 Shaxsiy kabinet\nTaklif qilgan do‘stlar: ${referralCounts.get(userId) || 0}\nBonus imkoniyatlar: ${bonusCredits.get(userId) || 0}\nTelegram ID: ${userId}`
      );
      return;
    }

    if (text === '🎁 Do‘st taklif qilish') {
      const me = await bot.getMe();

      await bot.sendMessage(
        userId,
        `🎁 Do‘stlaringizni taklif qiling:\nhttps://t.me/${me.username}?start=${userId}\n\n3 ta do‘st taklif qilsangiz 3 ta bepul xizmat imkoniyati va 1 ta bonus olasiz.`
      );
      return;
    }

    if (text === '🆘 Yordam') {
      await bot.sendMessage(
        userId,
        'Yordam kerak bo‘lsa, administratorga murojaat qiling.'
      );
      return;
    }

    if (text === '🎓 Slayd tayyorlash') {
      sessions.set(userId, { mode: 'slide_count' });

      await bot.sendMessage(
        userId,
        'Nechta slayd kerak? 1 dan 100 gacha son yuboring.'
      );
      return;
    }

    if (Object.prototype.hasOwnProperty.call(PRICES, text)) {
      await startPayment(userId, text);
      return;
    }

    const session = sessions.get(userId);

    if (session?.mode === 'slide_count') {
      const count = Number(text);

      if (!Number.isInteger(count) || count < 1 || count > 100) {
        await bot.sendMessage(
          userId,
          'Iltimos, 1 dan 100 gacha butun son kiriting.'
        );
        return;
      }

      sessions.set(userId, {
        mode: 'slide_topic',
        count
      });

      await bot.sendMessage(
        userId,
        `${count} ta slayd narxi: ${money(count * SLIDE_PRICE)}. Endi slayd mavzusini yuboring.`
      );
      return;
    }

    if (session?.mode === 'slide_topic') {
      sessions.delete(userId);

      await startPayment(
        userId,
        '🎓 Slayd tayyorlash',
        { count: session.count, topic: text }
      );
      return;
    }

  
    if (session?.mode === 'task') {
      const taskText = session.prompt || text;

      if (!taskText.trim()) {
        await bot.sendMessage(
          userId,
          'Topshiriq mavzusi va talablarini matn ko‘rinishida yuboring.'
        );
        return;
      }

      const orderId = `${userId}_${Date.now()}`;

      const order = {
        id: orderId,
        userId,
        service: session.service,
        status: 'processing',
        amount: session.amount,
        createdAt: new Date().toISOString()
      };

      orders.set(orderId, order);

      await bot.sendMessage(
        userId,
        '⏳ Topshiriqingiz tayyorlanmoqda...'
      );

      try {
        await createServiceResult(
          userId,
          session.service,
          taskText,
          session.count
        );

        order.status = 'completed';
        orders.set(orderId, order);

        if (session.freeUnits > 0) {
          setFreeUses(
            userId,
            session.service,
            getFreeUses(userId, session.service) + session.freeUnits
          );
        }

        if (session.bonusUsed) {
          const currentBonus = Number(
            bonusCredits.get(String(userId)) || 0
          );

          bonusCredits.set(
            String(userId),
            Math.max(0, currentBonus - 1)
          );
        }

        sessions.delete(userId);

        await bot.sendMessage(
          userId,
          '✅ Xizmatingiz tayyor! Natijani tekshirib chiqing.',
          mainKeyboard()
        );

      } catch (err) {
        console.error('Topshiriq bajarish xatosi:', err);
        order.status = 'error';
        orders.set(orderId, order);

        await bot.sendMessage(
          userId,
          '❌ Topshiriqni tayyorlashda xatolik yuz berdi. Bepul imkoniyatingiz sarflanmadi.'
        );
      }
    }
    
    }
  } catch (err) {
    console.error('Message handler xatosi:', err);
  }
});

app.post('/telegram-webhook', (req, res) => {
  const update = req.body;

  if (!update || typeof update.update_id !== 'number') {
    return res.sendStatus(400);
  }

  if (seenUpdates.has(update.update_id)) {
    return res.sendStatus(200);
  }

  seenUpdates.add(update.update_id);

  if (seenUpdates.size > 4000) {
    seenUpdates.clear();
  }

  res.sendStatus(200);

  bot.processUpdate(update);
});

app.get('/', (req, res) => {
  res.send('Shohjahon Digital Studio bot ishlayapti!');
});

const server = app.listen(PORT, async () => {
  console.log(`Server ${PORT} portda ishga tushdi`);

  try {
  await initStorage([
  sessions,
  payments,
  orders,
  referrals,
  referralCounts,
  bonusCredits,
  freeUses,
  rewarded,
  seenUpdates
]);
    if (!BASE_URL) {
      throw new Error('RENDER_EXTERNAL_URL topilmadi');
    }

    const webhookUrl = `${BASE_URL}/telegram-webhook`;

    const response = await fetch(
      `https://api.telegram.org/bot${TOKEN}/setWebhook`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: webhookUrl })
      }
    );

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(JSON.stringify(result));
    }

    console.log('Telegram webhook muvaffaqiyatli sozlandi');
  } catch (err) {
    console.error('Webhook xatosi:', err);
  }
});

process.on('unhandledRejection', err => {
  console.error('Kutilmagan xato:', err);
});

process.on('uncaughtException', err => {
  console.error('Dastur xatosi:', err);
});

    
