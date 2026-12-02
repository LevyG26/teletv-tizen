# התקנת TeleTV על טלוויזיית סמסונג

ההתקנה נעשית פעם אחת מהמחשב. אחריה האפליקציה מתעדכנת לבד בכל פתיחה, ואין צורך במחשב.
הכל חינמי: Tizen Studio, תעודת המפתח של סמסונג ו-GitHub Pages.

## 1. מצב מפתחים בטלוויזיה
1. בטלוויזיה, פתח את **Apps** (אפליקציות).
2. הקש בשלט **1 2 3 4 5**. נפתח חלון Developer Mode.
3. העבר ל-**On**, והזן את כתובת ה-IP של המחשב (ב-PowerShell: `ipconfig`, השורה IPv4).
4. כבה והדלק את הטלוויזיה (כיבוי מלא, לא רק המתנה).
5. רשום את כתובת ה-IP של הטלוויזיה: הגדרות > כללי > רשת > מצב רשת > הגדרות IP.

## 2. Tizen Studio במחשב
1. הורד והתקן את Tizen Studio מ-developer.tizen.org (ההתקנה ל-`C:\tizen-studio`).
2. בסיום נפתח Package Manager. בלשונית **Extension SDK** התקן:
   **Samsung Certificate Extension** ו-**TV Extensions** (הגרסה האחרונה).

## 3. חיבור הטלוויזיה ותעודה
1. ב-Tizen Studio: **Tools > Device Manager**, ואז **Remote Device Manager > +**. הזן את ה-IP של הטלוויזיה וחבר.
2. **Tools > Certificate Manager > +**, בחר **Samsung** ואז **TV**.
   - שם הפרופיל: **TeleTV** (בדיוק כך).
   - צור Author certificate חדש, התחבר עם חשבון Samsung (חינמי).
   - ב-Distributor certificate השאר את ברירת המחדל. ה-DUID של הטלוויזיה מתווסף אוטומטית כשהיא מחוברת.
3. ב-Device Manager, קליק ימני על הטלוויזיה > **Permit to install applications**.

## 4. התקנה
ב-PowerShell, בתיקיית הריפו:
```
powershell -ExecutionPolicy Bypass -File tools\install-tv.ps1 -TvIp <IP של הטלוויזיה>
```
בפעם הראשונה הסקריפט ישאל את api_id ו-api_hash (מ-my.telegram.org). הם נשמרים רק במחשב ובחבילה שבטלוויזיה, ולא מתפרסמים.

TeleTV יופיע ברשימת האפליקציות. בפתיחה הראשונה תתחבר עם קוד QR, כמו בסטרימר.
