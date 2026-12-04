
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const crypto = require('crypto');

const token = process.env.TELEGRAM_BOT_TOKEN;
const adminId = process.env.ADMIN_CHAT_ID;
const groqKey = process.env.GROQ_API_KEY;
const port = Number(process.env.PORT || 3000);

const humoCard = process.env.HUMO_CARD_NUMBER;
const uzcardCard = process.env.UZCARD_CARD_NUMBER;
const cardHolder = process.env.CARD_HOLDER_NAME || 'Shohjahon O‘rozov';

const channelId = process.env.TELEGRAM_CHANNEL_ID || '@shoh_voley';
const channelUrl = 'https://t.me/shoh_voley';

if (!token) throw new Error('TELEGRAM_BOT_TOKEN kiritilmagan!');
if (!groqKey) throw new Error('GROQ_API_KEY kiritilmagan!');

const webhookSecret = crypto.createHash('sha256').update(token).digest('hex');
const webhookPath = `/telegram/${webhookSecret}`;
const publicUrl = (process.env.RENDER_EXTERNAL_URL ||
  'https://shohjahon-site.onrender.com').replace(/\/$/, '');

const bot = new TelegramBot(token, { polling: false });
const app = express();

app.use(express.json({ limit: '1mb' }));

const users = new Map();
const freeUsed = new Set();
const processing = new Set();
const manualPayments = new Map();

const servicePrices = {
  '📢 Reklama': 2000,
  '💻 Dasturlash': 4000,
  '🎨 Rasm dizayni': 2000
};

const services = [
  '📢 Reklama',
  '💻 Dasturlash',
  '🤖 Sun’iy intellekt',
  '🎨 Rasm dizayni'
];

function mainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        ['📢 Reklama', '💻 Dasturlash'],
        ['🤖 Sun’iy intellekt', '🎨 Rasm dizayni']
      ],
      resize_keyboard: true
    }
  };
}

// Kanalga obunani tekshirish
async function isSubscribed(chatId) {
  try {
    const member = await bot.getChatMember(channelId, chatId);

    return (
      ['creator', 'administrator', 'member'].includes(member.status) ||
      (member.status === 'restricted' && member.is_member === true)
    );
  } catch (error) {
    console.error('Obunani tekshirish xatosi:', error.message);
    return false;
  }
}

// Obuna bo‘lmagan foydalanuvchiga xabar
async function requireSubscription(chatId) {
  const subscribed = await isSubscribed(chatId);

  if (subscribed) return true;

  await bot.sendMessage(
    chatId,
    '🔒 Shohjahon Digital Studio xizmatlaridan foydalanish uchun avval kanalimizga obuna bo‘ling!',
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '📢 Kanalga obuna bo‘lish',
              url: channelUrl
            }
          ],
          [
            {
              text: '✅ Obunani tekshirish',
              callback_data: 'check_subscription'
            }
          ]
        ]
      }
    }
  );

  return false;
}

// AI funksiyasi
async function askAI(question) {
  const response = await fetch(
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
            content: 'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida aniq, tushunarli va foydali javob ber.'
          },
          { role: 'user', content: question }
        ],
        temperature: 0.7,
        max_completion_tokens: 1000
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error('Groq API xatosi:', response.status, data);
    throw new Error(data.error?.message || `Groq HTTP ${response.status}`);
  }

  return data.choices?.[0]?.message?.content ||
    'Kechirasiz, javob tayyorlanmadi.';
}

// To‘lov usulini ko‘rsatish
async function showPaymentMethods(chatId, service, purpose, extra = {}) {
  const amount = purpose === 'ai' ? 1000 : servicePrices[service];

  manualPayments.set(chatId, {
    service,
    purpose,
    amount,
    ...extra,
    status: 'choosing_method'
  });

  await bot.sendMessage(
    chatId,
    `Xizmat: ${service}\nTo‘lov: ${amount.toLocaleString('en-US')} so‘m\n\nTo‘lov usulini tanlang:`,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: '💳 HUMO', callback_data: 'pay_humo' }],
          [{ text: '💳 UZCARD', callback_data: 'pay_uzcard' }]
        ]
      }
    }
  );
}

// To‘lov tasdiqlangandan keyin xizmatni boshlash
async function startPaidService(chatId, payment) {
  if (payment.purpose === 'ai') {
    await bot.sendMessage(
      chatId,
      'To‘lov administrator tomonidan tasdiqlandi. Javob tayyorlanmoqda...'
    );

    try {
      const answer = await askAI(payment.question);
      await bot.sendMessage(chatId, `🤖 Javob:\n\n${answer}`);
    } catch (error) {
      console.error('AI xatosi:', error);

      await bot.sendMessage(
        chatId,
        'To‘lov tasdiqlandi, lekin AI vaqtincha javob bera olmadi. Administrator bilan bog‘laning.'
      );

      if (adminId) {
        await bot.sendMessage(
          adminId,
          `AI xatosi. Foydalanuvchi ID: ${chatId}`
        );
      }
    }

    return;
  }

  users.set(chatId, {
    mode: 'order',
    service: payment.service,
    step: 'name'
  });

  await bot.sendMessage(
    chatId,
    'To‘lov tasdiqlandi! Buyurtmani rasmiylashtiramiz.\n\nIsmingizni yozing:'
  );
}

// Start buyrug‘i
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;

  users.delete(chatId);
  manualPayments.delete(chatId);

  if (String(chatId) !== String(adminId)) {
    if (!(await requireSubscription(chatId))) return;
  }

  await bot.sendMessage(
    chatId,
    'Assalomu alaykum! Shohjahon Digital Studio botiga xush kelibsiz!\n\nKerakli xizmatni tanlang:',
    mainKeyboard()
  );
});

// Tugmalar
bot.on('callback_query', async (query) => {
  const data = query.data;
  const chatId = query.from.id;
  const isAdmin = String(chatId) === String(adminId);

  try {
    // Obunani tekshirish tugmasi
    if (data === 'check_subscription') {
      const subscribed = await isSubscribed(chatId);

      if (subscribed) {
        await bot.answerCallbackQuery(query.id, {
          text: 'Obuna tasdiqlandi!'
        });

        await bot.sendMessage(
          chatId,
          '✅ Obuna tasdiqlandi! Xizmatlardan foydalanishingiz mumkin.',
          mainKeyboard()
        );
      } else {
        await bot.answerCallbackQuery(query.id, {
          text: 'Siz hali kanalga obuna bo‘lmagansiz.',
          show_alert: true
        });

        await requireSubscription(chatId);
      }

      return;
    }

    // Administrator tugmalari
    if (data.startsWith('approve:') || data.startsWith('reject:')) {
      if (!isAdmin) {
        return bot.answerCallbackQuery(query.id, {
          text: 'Bu amal faqat administrator uchun.'
        });
      }

      const parts = data.split(':');
      const action = parts[0];
      const userId = Number(parts[1]);
      const payment = manualPayments.get(userId);

      if (!payment || payment.status !== 'receipt_sent') {
        return bot.answerCallbackQuery(query.id, {
          text: 'Bu to‘lov topilmadi yoki oldin ko‘rib chiqilgan.'
        });
      }

      if (action === 'approve') {
        manualPayments.delete(userId);

        await bot.answerCallbackQuery(query.id, {
          text: 'To‘lov tasdiqlandi.'
        });

        await bot.sendMessage(
          chatId,
          `✅ ${userId} foydalanuvchining to‘lovi tasdiqlandi.`
        );

        await startPaidService(userId, payment);
      } else {
        payment.status = 'waiting_receipt';
        manualPayments.set(userId, payment);

        await bot.answerCallbackQuery(query.id, {
          text: 'To‘lov rad etildi.'
        });

        await bot.sendMessage(
          userId,
          '❌ To‘lov chekingiz rad etildi. Iltimos, chekni tekshirib, qaytadan yuboring.'
        );

        await bot.sendMessage(
          chatId,
          `❌ ${userId} foydalanuvchining to‘lovi rad etildi.`
        );
      }

      return;
    }

    // Mijozlar uchun majburiy obuna
    if (!isAdmin) {
      if (!(await requireSubscription(chatId))) {
        await bot.answerCallbackQuery(query.id);
        return;
      }
    }

    // HUMO yoki UZCARD
    if (data === 'pay_humo' || data === 'pay_uzcard') {
      const payment = manualPayments.get(chatId);

      if (!payment || payment.status !== 'choosing_method') {
        return bot.answerCallbackQuery(query.id, {
          text: 'To‘lov so‘rovi eskirgan. Qaytadan boshlang.'
        });
      }

      const isHumo = data === 'pay_humo';
      const card = isHumo ? humoCard : uzcardCard;
      const method = isHumo ? 'HUMO' : 'UZCARD';

      if (!card) {
        return bot.answerCallbackQuery(query.id, {
          text: `${method} kartasi hali sozlanmagan. Administratorga murojaat qiling.`
        });
      }

      payment.method = method;
      payment.status = 'waiting_receipt';
      manualPayments.set(chatId, payment);

      await bot.answerCallbackQuery(query.id);

      await bot.sendMessage(
        chatId,
        `💳 To‘lov ma’lumotlari\n\n` +
        `Xizmat: ${payment.service}\n` +
        `Summa: ${payment.amount.toLocaleString('en-US')} so‘m\n` +
        `Karta turi: ${method}\n` +
        `Karta raqami: ${card}\n` +
        `Karta egasi: ${cardHolder}\n\n` +
        `To‘lovni amalga oshiring va chek yoki to‘lov skrinshotini shu botga yuboring.`
      );
    }
  } catch (error) {
    console.error('Tugma xatosi:', error);

    await bot.answerCallbackQuery(query.id, {
      text: 'Xatolik yuz berdi.'
    }).catch(() => {});
  }
});

// Xabarlarni qayta ishlash
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;
  const isAdmin = String(chatId) === String(adminId);

  if (text && text.startsWith('/')) return;

  // Mijoz kanalga obuna bo‘lishi shart
  if (!isAdmin) {
    if (!(await requireSubscription(chatId))) return;
  }

  const payment = manualPayments.get(chatId);

  // To‘lov chekini qabul qilish
  if (payment && payment.status === 'waiting_receipt') {
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const hasDocument = Boolean(msg.document);

    if (!hasPhoto && !hasDocument) {
      return bot.sendMessage(
        chatId,
        'Iltimos, to‘lov chekini rasm yoki PDF hujjat shaklida yuboring.'
      );
    }

    if (!adminId) {
      return bot.sendMessage(
        chatId,
        'Administrator sozlanmagan. Keyinroq urinib ko‘ring.'
      );
    }

    try {
      await bot.forwardMessage(adminId, chatId, msg.message_id);

      payment.status = 'receipt_sent';
      manualPayments.set(chatId, payment);

      await bot.sendMessage(
        adminId,
        `🧾 Yangi to‘lov cheki!\n\n` +
        `Foydalanuvchi ID: ${chatId}\n` +
        `Xizmat: ${payment.service}\n` +
        `Summa: ${payment.amount} so‘m\n` +
        `Usul: ${payment.method}`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '✅ Tasdiqlash',
                  callback_data: `approve:${chatId}`
                },
                {
                  text: '❌ Rad etish',
                  callback_data: `reject:${chatId}`
                }
              ]
            ]
          }
        }
      );

      return bot.sendMessage(
        chatId,
        '✅ Chekingiz administratorga yuborildi. Tekshiruv natijasini kuting.'
      );
    } catch (error) {
      console.error('Chek yuborish xatosi:', error);

      return bot.sendMessage(
        chatId,
        'Chekni yuborishda xatolik yuz berdi. Qayta urinib ko‘ring.'
      );
    }
  }

  if (!text) return;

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
            ? 'Birinchi bepul savolingiz ishlatilgan. Keyingi savol narxi 1 000 so‘m. Savolingizni yozing:'
            : 'Birinchi savolingiz bepul! Savolingizni yozing:'
        );
      }

      return await showPaymentMethods(
        chatId,
        text,
        'order'
      );
    }

    const user = users.get(chatId);

    if (!user) {
      return await bot.sendMessage(
        chatId,
        'Avval /start bosib, xizmatni tanlang.'
      );
    }

    // AI
    if (user.mode === 'ai') {
      if (!freeUsed.has(chatId)) {
        await bot.sendMessage(
          chatId,
          'Savolingiz ko‘rib chiqilmoqda...'
        );

        try {
          const answer = await askAI(text);
          freeUsed.add(chatId);

          return await bot.sendMessage(
            chatId,
            `🤖 Javob:\n\n${answer}\n\nBirinchi savolingiz bepul edi. Keyingi savol narxi: 1 000 so‘m.`
          );
        } catch (error) {
          console.error('AI xatosi:', error);

          return await bot.sendMessage(
            chatId,
            'AI bilan bog‘lanishda xatolik yuz berdi. Bepul savolingiz sarflanmadi, qayta urinib ko‘ring.'
          );
        }
      }

      return await showPaymentMethods(
        chatId,
        '🤖 Sun’iy intellekt',
        'ai',
        { question: text }
      );
    }

    // Buyurtma rasmiylashtirish
    if (user.mode === 'order') {
      if (user.step === 'name') {
        user.name = text;
        user.step = 'phone';

        return await bot.sendMessage(
          chatId,
          'Telefon raqamingizni yozing:'
        );
      }

      if (user.step === 'phone') {
        user.phone = text;
        user.step = 'description';

        return await bot.sendMessage(
          chatId,
          'Buyurtmangiz haqida yozing:'
        );
      }

      if (user.step === 'description') {
        const order =
          `🆕 Yangi buyurtma!\n` +
          `Xizmat: ${user.service}\n` +
          `Ism: ${user.name}\n` +
          `Telefon: ${user.phone}\n` +
          `Buyurtma: ${text}\n` +
          `Foydalanuvchi ID: ${chatId}`;

        if (adminId) {
          await bot.sendMessage(adminId, order);
        }

        users.delete(chatId);

        return await bot.sendMessage(
          chatId,
          'Buyurtmangiz qabul qilindi. Rahmat!'
        );
      }
    }
  } catch (error) {
    console.error('Telegram xabarini qayta ishlash xatosi:', error);

    await bot.sendMessage(
      chatId,
      'Xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.'
    ).catch(() => {});
  } finally {
    processing.delete(updateKey);
  }
});

// Server
app.get('/', (_req, res) => {
  res.status(200).send('Shohjahon Digital Bot ishlayapti!');
});

// Telegram webhook
app.post(webhookPath, (req, res) => {
  const suppliedSecret = req.get(
    'x-telegram-bot-api-secret-token'
  );

  if (suppliedSecret !== webhookSecret) {
    return res.sendStatus(401);
  }

  res.sendStatus(200);

  try {
    bot.processUpdate(req.body);
  } catch (error) {
    console.error('Webhook update xatosi:', error);
  }
});

// Serverni ishga tushirish
const server = app.listen(port, async () => {
  console.log(`Server ${port} portda ishga tushdi`);

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/setWebhook`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          url: `${publicUrl}${webhookPath}`,
          secret_token: webhookSecret,
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: false
        })
      }
    );

    const result = await response.json();

    if (!response.ok || !result.ok) {
      throw new Error(
        result.description || `Telegram HTTP ${response.status}`
      );
    }

    console.log('Telegram webhook muvaffaqiyatli sozlandi');
  } catch (error) {
    console.error(
      'Telegram webhook sozlanmadi:',
      error.message
    );
  }
});

process.on('SIGTERM', () => {
  console.log('SIGTERM: server yopilmoqda');
  server.close(() => process.exit(0));
});
                                                       
