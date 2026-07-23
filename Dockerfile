# תמונת פריסה פשוטה ופורטבילית - עובדת על Northflank, Render, Koyeb וכל מארח שתומך ב-Docker.
FROM node:22-slim

WORKDIR /app

# מתקינים תלויות קודם (שכבת cache יעילה)
COPY package*.json ./
RUN npm install --omit=dev

# קוד האפליקציה
COPY src ./src
COPY public ./public

# האפליקציה קוראת את PORT מהסביבה; ברירת מחדל 3000 אם לא הוגדר.
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
