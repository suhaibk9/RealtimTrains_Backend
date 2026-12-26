require('dotenv').config();
const { createApp } = require('./app');

const port = process.env.PORT || 3000;

createApp({ token: process.env.RTT_TOKEN?.trim() }).listen(port, () => {
  console.log(`Server running on port ${port}`);
  if (!process.env.RTT_TOKEN) console.warn('RTT_TOKEN is not set');
});
