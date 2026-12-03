
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');

const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, {
  polling: true
});

const app = express();
const adminId = process.env.ADMIN_CHAT_ID;
const openaiKey = process.env.OPENAI_API_KEY;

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
  bot.sendMessage(msg.chat.id,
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
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${openaiKey}`
    },
    body: JSON.stringify({
      model: 'gpt-4.1-mini',
      instructions: 'Sen Shohjahon Digital Studio yordamchisisan. O‘zbek tilida aniq, tushunarli va foydali javob ber.',
      input: question
    })
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('OpenAI xatosi:', data);
    throw new Error('AI javob bera olmadi');
  }

  const answer = (data.output || [])
    .filter(item => item.type === 'message')
    .flatMap(item => item.content || [])
    .filter(item => item.type === 'output_text')
    .map(item => item.text)
    .join('\n');

  return answer || 'Kechirasiz, javob tayyorlanmadi.';
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  if (!text || text.startsWith('/')) return;

  if (services.includes(text)) {
    if (text === '🤖 Sun’iy intellekt') {
      users.set(chatId, { mode: 'ai' });
      return bot.sendMessage(chatId,
        'Birinchi savolingiz bepul! Savolingizni yozing:'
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
    return bot.sendMessage(chatId, 'Avval /start bosib, xizmatni tanlang.');
  }

  if (user.mode === 'ai') {
    if (freeUsed.has(chatId)) {
      if (adminId) {
        bot.sendMessage(adminId,
          `AI xizmatiga to‘lov so‘rovi.\nFoydalanuvchi ID: ${chatId}\nSavol: ${text}`
        );
      }

      return bot.sendMessage(chatId,
        'Bepul savolingiz ishlatildi. Keyingi savollar narxi 15 000 so‘m. To‘lovni amalga oshirish uchun administrator bilan bog‘laning.'
      );
    }

    await bot.sendMessage(chatId, 'Savolingiz ko‘rib chiqilmoqda...');

    try {
      const answer = await askAI(text);
      freeUsed.add(chatId);
      return bot.sendMessage(chatId,
        `🤖 Javob:\n\n${answer}\n\nBirinchi savolingiz bepul bo‘ldi. Keyingi savollar 15 000 so‘m.`
      );
    } catch (error) {
      console.error(error);
      return bot.sendMessage(chatId,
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

      if (adminId) await bot.sendMessage(adminId, order);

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
      
