
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');

const token = process.env.TELEGRAM_BOT_TOKEN;
const adminId = process.env.ADMIN_CHAT_ID;
const groqKey = process.env.GROQ_API_KEY;

if (!token) throw new Error('TELEGRAM_BOT_TOKEN kiritilmagan!');
if (!groqKey) throw new Error('GROQ_API_KEY kiritilmagan!');

const bot = new TelegramBot(token, { polling: true });
const app = express();

const users = new Map();
const freeUsed = new Set();

const services = [
  '📢 Reklama',
  '💻 Dasturlash',
  '🤖 Sun’iy intellekt',
  '🎨 Rasm dizayni'
];

bot.onText(/\/start/, (msg) => {
  users.delete(msg.chat.id);

  bot.sendMessage(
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
  const response = await fetch(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${groqKey}`
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [
          {
            role: 'system',
            content: 'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida aniq, tushunarli va foydali javob ber.'
          },
          {
            role: 'user',
            content: question
          }
        ],
        temperature: 0.7,
        max_tokens: 1000
      })
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error('Groq API xatosi:', response.status, data);
    throw new Error('Groq API javob bermadi');
  }

  return data.choices?.[0]?.message?.content ||
    'Kechirasiz, javob tayyorlanmadi.';
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  if (!text || text.startsWith('/')) return;

  if (services.includes(text)) {
    if (text === '🤖 Sun’iy intellekt') {
      users.set(chatId, { mode: 'ai' });

      return bot.sendMessage(
        chatId,
        freeUsed.has(chatId)
          ? 'Bepul savolingiz ishlatildi. Keyingi savollar 15 000 so‘m.'
          : 'Birinchi savolingiz bepul! Savolingizni yozing:'
      );
    }

    users.set(chatId, {
      mode: 'order',
      service: text,
      step: 'name'
    });

    return bot.sendMessage(chatId, 'Ismingizni yozing:');
  }

  const user = users.get(chatId);

  if (!user) {
    return bot.sendMessage(
      chatId,
      'Avval /start bosib, xizmatni tanlang.'
    );
  }

  if (user.mode === 'ai') {
    if (freeUsed.has(chatId)) {
      if (adminId) {
        await bot.sendMessage(
          adminId,
          `AI xizmatiga to‘lov so‘rovi.\nFoydalanuvchi ID: ${chatId}\nSavol: ${text}`
        );
      }

      return bot.sendMessage(
        chatId,
        'Bepul savolingiz ishlatildi. Keyingi savollar narxi 15 000 so‘m. To‘lov uchun administrator bilan bog‘laning.'
      );
    }

    await bot.sendMessage(chatId, 'Savolingiz ko‘rib chiqilmoqda...');

    try {
      const answer = await askAI(text);

      freeUsed.add(chatId);

      return bot.sendMessage(
        chatId,
        `🤖 Javob:\n\n${answer}\n\nBirinchi savolingiz bepul bo‘ldi. Keyingi savollar 15 000 so‘m.`
      );
    } catch (error) {
      console.error('AI xatosi:', error);

      return bot.sendMessage(
        chatId,
        'AI bilan bog‘lanishda xatolik yuz berdi. Keyinroq urinib ko‘ring.'
      );
    }
  }

  if (user.mode === 'order') {
    if (user.step === 'name') {
      user.name = text;
      user.step = 'phone';

      return bot.sendMessage(chatId, 'Telefon raqamingizni yozing:');
    }

    if (user.step === 'phone') {
      user.phone = text;
      user.step = 'description';

      return bot.sendMessage(chatId, 'Buyurtmangiz haqida yozing:');
    }

    if (user.step === 'description') {
      const order =
        `Yangi buyurtma!\nXizmat: ${user.service}\nIsm: ${user.name}\nTelefon: ${user.phone}\nBuyurtma: ${text}`;

      if (adminId) {
        await bot.sendMessage(adminId, order);
      }

      users.delete(chatId);

      return bot.sendMessage(chatId, 'Buyurtmangiz qabul qilindi. Rahmat!');
    }
  }
});

app.get('/', (req, res) => {
  res.send('Shohjahon Digital Bot ishlayapti!');
});

app.listen(process.env.PORT || 3000, () => {
  console.log('Server ishga tushdi');
});
  
