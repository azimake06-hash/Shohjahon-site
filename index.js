const TelegramBot = require('node-telegram-bot-api');
const express = require('express');

const token = process.env.TELEGRAM_BOT_TOKEN;
const adminId = process.env.ADMIN_CHAT_ID;

if (!token) {
  throw new Error('TELEGRAM_BOT_TOKEN kiritilmagan!');
}

const bot = new TelegramBot(token, { polling: true });
const app = express();

app.get('/', (req, res) => {
  res.send('Shohjahon Digital Bot ishlayapti!');
});

bot.onText(/\/start/, (msg) => {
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

bot.onText(/\/id/, (msg) => {
  bot.sendMessage(msg.chat.id, `Sizning ID: ${msg.chat.id}`);
});

bot.on('message', async (msg) => {
  const text = msg.text;
  if (!text || text.startsWith('/') || text === '/start') return;

  if (['📢 Reklama', '💻 Dasturlash', '🤖 Sun’iy intellekt', '🎨 Rasm dizayni'].includes(text)) {
    bot.sendMessage(msg.chat.id, 'Ismingizni yozing:');
    bot.once('message', (nameMsg) => {
      bot.sendMessage(nameMsg.chat.id, 'Telefon raqamingizni yozing:');
      bot.once('message', (phoneMsg) => {
        bot.sendMessage(phoneMsg.chat.id, 'Buyurtmangiz haqida yozing:');
        bot.once('message', (descMsg) => {
          const order = `Yangi buyurtma!\nXizmat: ${text}\nIsm: ${nameMsg.text}\nTelefon: ${phoneMsg.text}\nBuyurtma: ${descMsg.text}`;
          if (adminId) bot.sendMessage(adminId, order);
          bot.sendMessage(descMsg.chat.id, 'Buyurtmangiz qabul qilindi. Rahmat!');
        });
      });
    });
  }
});

app.listen(process.env.PORT || 3000, () => {
  console.log('Server ishga tushdi');
});
