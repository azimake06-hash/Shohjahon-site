
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const crypto = require('crypto');
const PptxGenJS = require('pptxgenjs');
const PDFDocument = require('pdfkit');

const token = process.env.TELEGRAM_BOT_TOKEN;
const adminId = String(process.env.ADMIN_CHAT_ID || '');
const groqKey = process.env.GROQ_API_KEY;
const port = Number(process.env.PORT || 10000);
const channel = process.env.TELEGRAM_CHANNEL_ID || '@shoh_voley';
const channelUrl = 'https://t.me/shoh_voley';
const humo = process.env.HUMO_CARD_NUMBER || '';
const uzcard = process.env.UZCARD_CARD_NUMBER || '';
const holder = process.env.CARD_HOLDER_NAME || 'Shohjahon O‘rozov';

if (!token) throw new Error('TELEGRAM_BOT_TOKEN kiritilmagan');
if (!groqKey) throw new Error('GROQ_API_KEY kiritilmagan');

const bot = new TelegramBot(token, { polling: false });
const app = express();
app.use(express.json({ limit: '2mb' }));

const PRICE = {
  '📢 Reklama': 10000,
  '💻 Dasturlash': 20000,
  '🤖 AI savol-javob': 5000,
  '🎨 Rasm dizayni': 5000,
  '📝 Referat': 5000,
  '📚 Mustaqil ish': 5000
};

const SLIDE_PRICE = 5000;
const sessions = new Map();
const payments = new Map();
const orders = new Map();
const referrals = new Map();
const invited = new Map();
const rewarded = new Set();
const bonusCredits = new Map();
const seenUpdates = new Set();

const money = n => `${Number(n).toLocaleString('en-US')} so‘m`;
const admin = id => String(id) === adminId;

function menu() {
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

async function isSub(id) {
  try {
    const m = await bot.getChatMember(channel, id);
    return ['creator', 'administrator', 'member'].includes(m.status) ||
      (m.status === 'restricted' && m.is_member === true);
  } catch (e) {
    console.error('Obuna tekshiruvi:', e.message);
    return false;
  }
}

async function gate(id) {
  if (admin(id) || await isSub(id)) return true;

  await bot.sendMessage(
    id,
    '🔒 Botdan foydalanish uchun avval kanalimizga obuna bo‘ling.',
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📢 Kanalga obuna bo‘lish', url: channelUrl }],
          [{ text: '✅ Obunani tekshirish', callback_data: 'sub_check' }]
        ]
      }
    }
  );
  return false;
}

async function askAI(prompt, system) {
  const r = await fetch(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqKey}`
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [
          {
            role: 'system',
            content: system || 'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida sifatli va tushunarli javob ber.'
          },
          { role: 'user', content: prompt }
        ],
        temperature: 0.65,
        max_completion_tokens: 5000
      })
    }
  );

  const data = await r.json().catch(() => ({}));

  if (!r.ok) {
    throw new Error(data.error?.message || `Groq HTTP ${r.status}`);
  }

  return data.choices?.[0]?.message?.content || 'Javob tayyorlanmadi.';
}

async function paymentMenu(id, service, details = {}) {
  const amount = service === '🎓 Slayd tayyorlash'
    ? Number(details.count) * SLIDE_PRICE
    : PRICE[service];

  payments.set(id, {
    service,
    details,
    amount,
    status: 'method'
  });

  await bot.sendMessage(
    id,
    `🧾 Xizmat: ${service}\n${details.count ? `Slaydlar: ${details.count} ta\n` : ''}Jami: ${money(amount)}\n\nTo‘lov turini tanlang:`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💳 HUMO', callback_data: 'humo' }],
          [{ text: '💳 UZCARD', callback_data: 'uzcard' }],
          [{ text: 'Bekor qilish', callback_data: 'cancel' }]
        ]
      }
    }
  );
}

async function makeSlides(id, topic, count) {
  await bot.sendMessage(id, '⏳ AI slayd matnlarini tayyorlamoqda...');

  const raw = await askAI(
    `Mavzu: ${topic}\n${count} ta slayd uchun faqat JSON qaytar: {"title":"...","slides":[{"heading":"...","bullets":["...","...","..."],"notes":"..."}]}. O‘zbek tilida, sodda, tabiiy, talaba o‘zi tayyorlagandek yoz. Fakt va manbalarni uydirma qilma.`,
    'Sen taqdimot mutaxassisisan. Faqat yaroqli JSON qaytar, markdown qo‘shma.'
  );

  let data;

  try {
    data = JSON.parse(
      raw.replace(/^```json/i, '').replace(/```$/, '').trim()
    );
  } catch {
    throw new Error('AI slayd javobini JSON shaklida qaytarmadi. Qayta urinib ko‘ring.');
  }

  if (!Array.isArray(data.slides) || !data.slides.length) {
    throw new Error('Slayd mazmuni bo‘sh.');
  }

  const slides = data.slides.slice(0, count);
  const pptx = new PptxGenJS();

  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Shohjahon Digital Studio';
  pptx.subject = topic;
  pptx.title = data.title || topic;
  pptx.theme = {
    headFontFace: 'Aptos Display',
    bodyFontFace: 'Aptos',
    lang: 'uz-UZ'
  };

  slides.forEach((item, i) => {
    const s = pptx.addSlide();

    s.background = {
      color: i % 2 ? 'F5F7FA' : 'FFFFFF'
    };

    s.addText(item.heading || `Slayd ${i + 1}`, {
      x: 0.6,
      y: 0.35,
      w: 12,
      h: 0.65,
      fontFace: 'Aptos Display',
      fontSize: 26,
      bold: true,
      color: '17365D',
      margin: 0.04
    });

    s.addShape(pptx.ShapeType.line, {
      x: 0.6,
      y: 1.12,
      w: 12,
      h: 0,
      line: { color: '4F81BD', width: 2 }
    });

    const bullets = (item.bullets || []).map(t => ({
      text: String(t),
      options: {
        bullet: { indent: 18 },
        hanging: 4,
        breakLine: true
      }
    }));

    s.addText(
      bullets.length ? bullets : String(item.notes || ''),
      {
        x: 0.9,
        y: 1.55,
        w: 11.3,
        h: 4.9,
        fontSize: 19,
        color: '263238',
        breakLine: false,
        paraSpaceAfterPt: 14,
        fit: 'shrink',
        margin: 0.12,
        valign: 'mid'
      }
    );

    s.addText(`${i + 1} / ${slides.length}`, {
      x: 11.55,
      y: 7.05,
      w: 1,
      h: 0.25,
      fontSize: 9,
      color: '777777',
      align: 'right'
    });
  });

  const pptxBuffer = await pptx.write({
    outputType: 'nodebuffer'
  });

  const pdfBuffer = await new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48
    });

    const chunks = [];

    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    slides.forEach((item, i) => {
      if (i) doc.addPage();

      doc.fontSize(19)
        .fillColor('#17365D')
        .text(item.heading || `Slayd ${i + 1}`);

      doc.moveDown();

      doc.fontSize(12).fillColor('#222222');

      (item.bullets || []).forEach(b => {
        doc.text(`• ${b}`, { paragraphGap: 8 });
      });

      if (item.notes) {
        doc.moveDown();
        doc.fontSize(10)
          .fillColor('#555555')
          .text(item.notes);
      }
    });

    doc.end();
  });

  await bot.sendDocument(
    id,
    pptxBuffer,
    {},
    {
      filename: 'taqdimot.pptx',
      contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    }
  );

  await bot.sendDocument(
    id,
    pdfBuffer,
    {},
    {
      filename: 'taqdimot.pdf',
      contentType: 'application/pdf'
    }
  );
}

async function createWork(id, service, details, slideCount) {
  if (service === '🎓 Slayd tayyorlash') {
    return makeSlides(id, details, slideCount);
  }

  const instructions = {
    '📝 Referat': 'Referat tuz: sarlavha, reja, kirish, mavzuli bo‘limlar, xulosa, foydalanilgan adabiyotlar. Uydirma manbalarni kiritma.',
    '📚 Mustaqil ish': 'Mustaqil ish tayyorla: reja, maqsad, nazariy qism, misollar, xulosa va manbalar. Uydirma fakt yozma.',
    '🤖 AI savol-javob': 'Savolga asosli va tushunarli javob ber, misollar keltir.',
    '💻 Dasturlash': 'Dasturlash vazifasini bajar, kodni izohla va sinash usulini ko‘rsat.',
    '🎨 Rasm dizayni': 'Rasm dizayni uchun kompozitsiya, rang, matn va batafsil dizayn yo‘riqnomasini tuz. Rasm faylini yaratish xizmati hali ulanmagan.',
    '📢 Reklama': 'Reklama sarlavhasi, matni, chaqiriq va auditoriyaga mos 2 variant yoz.'
  };

  const answer = await askAI(details, instructions[service]);
  await bot.sendMessage(id, answer.slice(0, 4000));
}

async function referral(id, inviter) {
  if (!inviter || inviter === id || referrals.has(id)) return;

  referrals.set(id, inviter);

  const n = (invited.get(inviter) || 0) + 1;
  invited.set(inviter, n);

  if (n >= 3 && !rewarded.has(inviter)) {
    rewarded.add(inviter);
    bonusCredits.set(
      inviter,
      (bonusCredits.get(inviter) || 0) + 4
    );

    await bot.sendMessage(
      inviter,
      '🎉 3 ta do‘st taklif qildingiz! Sizga 3 ta bepul imkoniyat + 1 bonus berildi.'
    );
  }
}

bot.onText(/\/start(?:\s+(\d+))?/, async (msg, match) => {
  const id = msg.chat.id;

  try {
    if (!await gate(id)) return;

    if (match && match[1]) {
      await referral(id, Number(match[1]));
    }

    sessions.delete(id);

    await bot.sendMessage(
      id,
      'Assalomu alaykum! Shohjahon Digital Studio botiga xush kelibsiz. Xizmatni tanlang:',
      menu()
    );

    if (admin(id)) {
      await bot.sendMessage(id, 'Admin panel:', {
        reply_markup: {
          inline_keyboard: [
            [{ text: '📊 Statistika', callback_data: 'stats' }],
            [{ text: '📦 Buyurtmalar', callback_data: 'orders' }]
          ]
        }
      });
    }
  } catch (e) {
    console.error('/start', e);
  }
});

bot.on('callback_query', async q => {
  const id = q.from.id;
  const data = q.data || '';

  try {
    if (data === 'sub_check') {
      const ok = await isSub(id);

      await bot.answerCallbackQuery(q.id, {
        text: ok ? 'Obuna tasdiqlandi' : 'Avval kanalga obuna bo‘ling',
        show_alert: !ok
      });

      if (ok) {
        await bot.sendMessage(id, 'Obuna tasdiqlandi!', menu());
      }
      return;
    }

    if (data === 'cancel') {
      payments.delete(id);
      await bot.answerCallbackQuery(q.id, {
        text: 'Bekor qilindi'
      });
      return;
    }

    if (data === 'stats' || data === 'orders') {
      if (!admin(id)) {
        return bot.answerCallbackQuery(q.id, {
          text: 'Faqat admin uchun'
        });
      }

      if (data === 'stats') {
        await bot.sendMessage(
          id,
          `📊 To‘lov yozuvlari: ${payments.size}\nBuyurtmalar: ${orders.size}\nTakliflar: ${[...invited.values()].reduce((a, b) => a + b, 0)}`
        );
      } else {
        await bot.sendMessage(
          id,
          [...orders.values()].slice(-20)
            .map(o => `${o.service} — ${o.status}`)
            .join('\n') || 'Buyurtma yo‘q.'
        );
      }

      await bot.answerCallbackQuery(q.id);
      return;
    }

    if (data.startsWith('approve:') || data.startsWith('reject:')) {
      if (!admin(id)) {
        return bot.answerCallbackQuery(q.id, {
          text: 'Ruxsat yo‘q'
        });
      }

      const [act, userText] = data.split(':');
      const uid = Number(userText);
      const p = payments.get(uid);

      if (!p || p.status !== 'receipt') {
        return bot.answerCallbackQuery(q.id, {
          text: 'Chek topilmadi'
        });
      }

      if (act === 'approve') {
        p.status = 'approved';
        payments.set(uid, p);

        await bot.answerCallbackQuery(q.id, {
          text: 'Tasdiqlandi'
        });

        sessions.set(uid, {
          mode: 'task',
          service: p.service,
          amount: p.amount,
          count: p.details.count
        });

        await bot.sendMessage(
          uid,
          '✅ To‘lov tasdiqlandi. Endi topshiriq mavzusi va talablarini yuboring. Fayl bo‘lsa, hujjat sifatida yuborishingiz mumkin.'
        );
      } else {
        p.status = 'waiting_receipt';
        payments.set(uid, p);

        await bot.answerCallbackQuery(q.id, {
          text: 'Rad etildi'
        });

        await bot.sendMessage(
          uid,
          '❌ Chek rad etildi. Iltimos, to‘g‘ri chekni qayta yuboring.'
        );
      }
      return;
    }

    if (data === 'humo' || data === 'uzcard') {
      if (!await gate(id)) {
        return bot.answerCallbackQuery(q.id);
      }

      const p = payments.get(id);

      if (!p || p.status !== 'method') {
        return bot.answerCallbackQuery(q.id, {
          text: 'Buyurtma eskirgan'
        });
      }

      const card = data === 'humo' ? humo : uzcard;

      if (!card) {
        return bot.answerCallbackQuery(q.id, {
          text: 'Karta sozlanmagan',
          show_alert: true
        });
      }

      p.method = data.toUpperCase();
      p.status = 'waiting_receipt';
      payments.set(id, p);

      await bot.answerCallbackQuery(q.id);

      await bot.sendMessage(
        id,
        `💳 ${p.method}\nKarta: ${card}\nKarta egasi: ${holder}\nSumma: ${money(p.amount)}\n\nTo‘lovdan keyin chek rasmini yoki PDF faylni yuboring.`
      );
    }
  } catch (e) {
    console.error('callback', e);
    await bot.answerCallbackQuery(q.id, {
      text: 'Xatolik'
    }).catch(() => {});
  }
});

bot.on('message', async msg => {
  const id = msg.chat.id;
  const text = msg.text || '';

  if (text.startsWith('/')) return;

  try {
    if (!await gate(id)) return;

    const p = payments.get(id);

    if (p && p.status === 'waiting_receipt') {
      if (!(msg.photo?.length || msg.document)) {
        return bot.sendMessage(
          id,
          'Chekni rasm yoki PDF shaklida yuboring.'
        );
      }

      await bot.forwardMessage(adminId, id, msg.message_id);

      p.status = 'receipt';
      payments.set(id, p);

      await bot.sendMessage(
        adminId,
        `🧾 To‘lov cheki\nFoydalanuvchi: ${id}\nXizmat: ${p.service}\nSumma: ${money(p.amount)}\nUsul: ${p.method}`,
        {
          reply_markup: {
            inline_keyboard: [[
              {
                text: '✅ Tasdiqlash',
                callback_data: `approve:${id}`
              },
              {
                text: '❌ Rad etish',
                callback_data: `reject:${id}`
              }
            ]]
          }
        }
      );

      return bot.sendMessage(
        id,
        'Chek adminga yuborildi. Tasdiqni kuting.'
      );
    }

    if (!text) return;

    if (text === '👤 Mening kabinetim') {
      return bot.sendMessage(
        id,
        `👤 Kabinet\nTakliflar: ${invited.get(id) || 0}\nBepul imkoniyatlar: ${bonusCredits.get(id) || 0}\nID: ${id}`
      );
    }

    if (text === '🎁 Do‘st taklif qilish') {
      const me = await bot.getMe();

      return bot.sendMessage(
        id,
        `Do‘stlaringizga havola yuboring:\nhttps://t.me/${me.username}?start=${id}\n\n3 ta do‘st taklif qilsangiz 3 ta bepul imkoniyat + 1 bonus olasiz.`
      );
    }

    if (text === '🆘 Yordam') {
      return bot.sendMessage(
        id,
        'Yordam uchun administratorga murojaat qiling.'
      );
    }

    if (text === '🎓 Slayd tayyorlash') {
      sessions.set(id, { mode: 'slide_count' });

      return bot.sendMessage(
        id,
        'Nechta slayd kerak? 1 dan 100 gacha son yuboring.'
      );
    }

    if (Object.hasOwn(PRICE, text)) {
      return paymentMenu(id, text);
    }

    const s = sessions.get(id);

    if (s?.mode === 'slide_count') {
      const n = Number(text);

      if (!Number.isInteger(n) || n < 1 || n > 100) {
        return bot.sendMessage(
          id,
          '1 dan 100 gacha butun son kiriting.'
        );
      }

      sessions.set(id, {
        mode: 'slide_topic',
        count: n
      });

      return bot.sendMessage(
        id,
        `${n} ta slayd narxi ${money(n * SLIDE_PRICE)}. Endi mavzu va o‘qituvchi talablarini yuboring.`
      );
    }

    if (s?.mode === 'slide_topic') {
      sessions.delete(id);

      return paymentMenu(
        id,
        '🎓 Slayd tayyorlash',
        { count: s.count, topic: text }
      );
    }

    if (s?.mode === 'task') {
      const orderId = `${id}_${Date.now()}`;

      orders.set(orderId, {
        userId: id,
        service: s.service,
        status: 'processing',
        amount: s.amount
      });

      await bot.sendMessage(
        id,
        '⏳ AI topshirig‘ingizni bajarmoqda...'
      );

      try {
        const prompt = s.service === '🎓 Slayd tayyorlash'
          ? (s.topic || text)
          : text;

        await createWork(
          id,
          s.service,
          prompt,
          s.count
        );

        orders.get(orderId).status = 'completed';

        await bot.sendMessage(
          id,
          '✅ Tayyor! Natijani tekshirib chiqing.',
          menu()
        );
      } catch (e) {
        console.error('AI task', e);

        orders.get(orderId).status = 'error';

        await bot.sendMessage(

  if (seenUpdates.size > 4000) {
    seenUpdates.clear();
  }

  res.sendStatus(200);
  bot.processUpdate(req.body);
});

const server = app.listen(port, async () => {
  console.log(`Server ${port} portda ishga tushdi`);

  try {
    if (!base) {
      throw new Error('RENDER_EXTERNAL_URL topilmadi');
    }

    const r = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          url: `${base}${path}`,
          secret_token: secret,
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: false
        })
      }
    );

    const d = await r.json();

    if (!r.ok || !d.ok) {
      throw new Error(d.description || `HTTP ${r.status}`);
    }

    console.log('Telegram webhook muvaffaqiyatli sozlandi');
  } catch (e) {
    console.error('Webhook xatosi:', e.message);
  }
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
                           
