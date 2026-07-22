import { openDb } from './db.js';
import { createApp } from './app.js';

const PORT = process.env.PORT || 3000;
const db = openDb();
const app = createApp(db);

const server = app.listen(PORT, () => {
  console.log(`אפליקציית ניהול התקציב פועלת: http://localhost:${PORT}`);
});

// סגירה מסודרת כדי לא לאבד כתיבות ל-DB.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
