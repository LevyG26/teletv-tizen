# התקנת TeleTV על טלוויזיית סמסונג

ההתקנה נעשית פעם אחת מהמחשב. אחריה האפליקציה מתעדכנת לבד בכל פתיחה, ואין צורך במחשב.
הכל חינמי: תוסף Tizen ל-VS Code, תעודת המפתח של סמסונג ו-GitHub Pages. (Tizen Studio הוצא משימוש, לא להתקין.)

## 1. מצב מפתחים בטלוויזיה
1. מסך **Apps**, ואז **123** בשלט והקשת **1 2 3 4 5** (בלי ללחוץ אישור). נפתח חלון Developer Mode.
2. **On**, ובשדות Host PC IP את כתובת המחשב (ב-PowerShell: `ipconfig`).
   **בתפריט בעברית השדות נקלטים מימין לשמאל: מקלידים את הכתובת הפוך.** למשל 192.168.0.16 מוזן כך שעל
   המסך רואים `16 . 0 . 168 . 192`. אפשר לבדוק מה נשמר בכתובת `http://<IP של הטלוויזיה>:8001/api/v2/` (developerIP).
3. אתחול מלא: החזקת כפתור ההפעלה כ-5 שניות.

## 2. במחשב
1. ב-VS Code: הרחבות > **Tizen** > Install. בפאנל Tizen: Use default path, ואז Package Manager > התקנת **TV**.
2. חומת האש: כלל שמתיר את `sdb.exe` (תיקיית `%USERPROFILE%\.tizen-extension-platform\server\sdktools\data\tools`).
3. Certificate Manager > Create: שם פרופיל **TeleTV**, סוג **Samsung**, התחברות עם חשבון Samsung,
   וב-Distributor: Add individual DUIDs עם ה-DUID של הטלוויזיה.

## 3. התקנה
```
powershell -ExecutionPolicy Bypass -File tools\install-tv.ps1 -TvIp <IP של הטלוויזיה>
```
בפעם הראשונה הסקריפט ישאל את api_id ו-api_hash (מ-my.telegram.org). הם נשמרים רק במחשב ובחבילה שבטלוויזיה.
