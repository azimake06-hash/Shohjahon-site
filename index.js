
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const crypto = require('crypto');

const token = process.env.TELEGRAM_BOT_TOKEN;
const adminId = process.env.ADMIN_CHAT_ID;
const groqKey = process.env.GROQ_API_KEY;
const port = Number(process.env.PORT || 3000);

if (!token) throw new Error('TELEGRAM_BOT_TOKEN kiritilmagan!');
if (!groqKey) throw new Error('GROQ_API_KEY kiritilmagan!');

const webhookSecret = crypto.createHash('sha256').update(token).digest('hex');
const webhookPath = `/telegram/${webhookSecret}`;
const publicUrl = (process.env.RENDER_EXTERNAL_URL || 'https://shohjahon-site.onrender.com').replace(/\/$/, '');

const bot = new TelegramBot(token, { polling: false });
const app = express();
app.use(express.json({ limit: '1mb' }));

const users = new Map();
const freeUsed = new Set();
const processing = new Set();
const pendingPayments = new Map();
const paidPayloads = new Set();

const services = [
  '📢 Reklama',
  '💻 Dasturlash',
  '🤖 Sun’iy intellekt',
  '🎨 Rasm dizayni'
];

const servicePrices = {
  '📢 Reklama': 2,
  '💻 Dasturlash': 4,
  '🎨 Rasm dizayni': 2
};

bot.onText(/\/start/, async (msg) => {
  users.delete(msg.chat.id);
  await bot.sendMessage(
    msg.chat.id,
    'Assalomu alaykum! Shohjahon Digital Studio botiga xush kelibsiz! Xizmatni tanlang:',
    {
      reply_markup: {
        keyboard: [
          ['📢 Reklama', '💻 Dasturlash'],
          ['🤖 Sun’iy intellekt', '🎨 Rasm dizayni']
        ],
        resize_keyboard: true
      }
    }
  );
});

async function askAI(question) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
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
          content: 'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida aniq, tushunarli va foydali javob ber.'
        },
        { role: 'user', content: question }
      ],
      temperature: 0.7,
      max_completion_tokens: 1000
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Groq API xatosi:', response.status, data);
    throw new Error(data.error?.message || `Groq HTTP ${response.status}`);
  }
  return data.choices?.[0]?.message?.content || 'Kechirasiz, javob tayyorlanmadi.';
}

async function sendStarsInvoice(chatId, service, stars, purpose, extra = {}) {
  const payload = crypto.randomUUID();
  pendingPayments.set(payload, { chatId, service, purpose, ...extra });

  try {
    await bot.sendInvoice(
      chatId,
      `${service} xizmati`,
      purpose === 'ai'
        ? 'AI xizmatidan bitta savol uchun foydalanish'
        : `${service} bo‘yicha buyurtma`,
      payload,
      '',
      'XTR',
      [{ label: service, amount: stars }]
    );
  } catch (error) {
    pendingPayments.delete(payload);
    console.error('Invoice yuborish xatosi:', error);
    await bot.sendMessage(
      chatId,
      'To‘lov oynasini ochishda xatolik yuz berdi. Birozdan keyin qayta urinib ko‘ring.'
    );
  }
}

bot.on('pre_checkout_query', async (query) => {
  const pending = pendingPayments.get(query.invoice_payload);
  if (!pending || pending.chatId !== query.from.id) {
    return bot.answerPreCheckoutQuery(query.id, false, {
      error_message: 'To‘lov so‘rovi eskirgan. Iltimos, qaytadan buyurtma bering.'
    });
  }
  return bot.answerPreCheckoutQuery(query.id, true);
});

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;

  if (msg.successful_payment) {
    const payment = msg.successful_payment;
    const payload = payment.invoice_payload;
    const pending = pendingPayments.get(payload);

    if (!pending || paidPayloads.has(payload)) return;
    if (payment.currency !== 'XTR') return;

    pendingPayments.delete(payload);
    paidPayloads.add(payload);

    if (adminId) {
      try {
        await bot.sendMessage(
          adminId,
          `Yangi to‘lov!\nXizmat: ${pending.service}\nFoydalanuvchi ID: ${chatId}\nMiqdor: ${payment.total_amount} ⭐\nTelegram to‘lov ID: ${payment.telegram_payment_charge_id}`
        );
      } catch (error) {
        console.error('Adminga to‘lov xabari yuborilmadi:', error.message);
      }
    }

    if (pending.purpose === 'ai') {
      await bot.sendMessage(chatId, 'To‘lov qabul qilindi! Savolingizga javob tayyorlayapman...');
      try {
        const answer = await askAI(pending.question);
        await bot.sendMessage(chatId, `🤖 Javob:\n\n${answer}`);
      } catch (error) {
        console.error('AI xatosi:', error);
        await bot.sendMessage(
          chatId,
          'To‘lov qabul qilindi, lekin AI vaqtincha javob bera olmadi. Administrator bilan bog‘laning.'
        );
        if (adminId) {
          await bot.sendMessage(
            adminId,
            `AI javobida xatolik. Foydalanuvchi ID: ${chatId}. To‘lov ID: ${payment.telegram_payment_charge_id}`
          );
        }
      }
      return;
    }

    users.set(chatId, { mode: 'order', service: pending.service, step: 'name' });
    await bot.sendMessage(
      chatId,
      'To‘lov qabul qilindi! Buyurtmani rasmiylashtiramiz.\nIsmingizni yozing:'
    );
    return;
  }

  const text = msg.text;
  if (!text || text.startsWith('/')) return;

  const updateKey = `${chatId}:${msg.message_id}`;
  if (processing.has(updateKey)) return;
  processing.add(updateKey);

  try {
    if (services.includes(text)) {
      if (text === '🤖 Sun’iy intellekt') {
        users.set(chatId, { mode: 'ai' });
        return await bot.sendMessage(
          chatId,
          freeUsed.has(chatId)
            ? 'Birinchi bepul savolingiz ishlatilgan. Keyingi savol uchun 1 ⭐ to‘lov qilinadi. Savolingizni yozing:'
            : 'Birinchi savolingiz bepul! Savolingizni yozing:'
        );
      }

      return await sendStarsInvoice(chatId, text, servicePrices[text], 'order');
    }

    const user = users.get(chatId);
    if (!user) {
      return await bot.sendMessage(chatId, 'Avval /start bosib, xizmatni tanlang.');
    }

    if (user.mode === 'ai') {
      if (!freeUsed.has(chatId)) {
        await bot.sendMessage(chatId, 'Savolingiz ko‘rib chiqilmoqda...');
        try {
          const answer = await askAI(text);
          freeUsed.add(chatId);
          return await bot.sendMessage(
            chatId,
            `🤖 Javob:\n\n${answer}\n\nBirinchi savolingiz bepul edi. Keyingi savol narxi: 1 ⭐.`
          );
        } catch (error) {
          console.error('AI xatosi:', error);
          return await bot.sendMessage(
            chatId,
            'AI bilan bog‘lanishda xatolik yuz berdi. Bepul savolingiz sarflanmadi, qayta urinib ko‘ring.'
          );
        }
      }

      return await sendStarsInvoice(chatId, '🤖 Sun’iy intellekt', 1, 'ai', {
        question: text
      });
    }

    if (user.mode === 'order') {
      if (user.step === 'name') {
        user.name = text;
        user.step = 'phone';
        return await bot.sendMessage(chatId, 'Telefon raqamingizni yozing:');
      }

      if (user.step === 'phone') {
        user.phone = text;
        user.step = 'description';
        return await bot.sendMessage(chatId, 'Buyurtmangiz haqida yozing:');
      }

      if (user.step === 'description') {
        const order =
          `Yangi buyurtma!\nXizmat: ${user.service}\nIsm: ${user.name}\nTelefon: ${user.phone}\nBuyurtma: ${text}\nFoydalanuvchi ID: ${chatId}`;

        if (adminId) await bot.sendMessage(adminId, order);
        users.delete(chatId);
        return await bot.sendMessage(chatId, 'Buyurtmangiz qabul qilindi. Rahmat!');
      }
    }
  } catch (error) {
    console.error('Telegram xabarini qayta ishlash xatosi:', error);
    try {
      await bot.sendMessage(
        chatId,
        'Xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.'
      );
    } catch (sendError) {
      console.error('Telegramga javob yuborilmadi:', sendError.message);
    }
  } finally {
    processing.delete(updateKey);
  }
});

app.get('/', (_req, res) => {
  res.status(200).send('Shohjahon Digital Bot ishlayapti!');
});

app.post(webhookPath, (req, res) => {
  const suppliedSecret = req.get('x-telegram-bot-api-secret-token');
  if (suppliedSecret !== webhookSecret) return res.sendStatus(401);

  res.sendStatus(200);
  try {
    bot.processUpdate(req.body);
  } catch (error) {
    console.error('Webhook update xatosi:', error);
  }
});

const server = app.listen(port, async () => {
  console.log(`Server ${port} portda ishga tushdi`);

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `${publicUrl}${webhookPath}`,
        secret_token: webhookSecret,
        allowed_updates: ['message', 'pre_checkout_query'],
        drop_pending_updates: false
      })
    });

    const result = await response.json();
    if (!response.ok || !result.ok) {
      throw new Error(result.description || `Telegram HTTP ${response.status}`);
    }
    console.log('Telegram webhook muvaffaqiyatli sozlandi');
  } catch (error) {
    console.error('Telegram webhook sozlanmadi:', error.message);
  }
});

process.on('SIGTERM', () => {
  console.log('SIGTERM: server yopilmoqda');
  server.close(() => process.exit(0));
});
           
