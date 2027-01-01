# المشي الياباني · Japanese Walking

تطبيق ويب (PWA): مؤقّت 3 دقائق مشي سريع و3 بطيء بتنبيه صوتي، عدّ خطوات ومسافة من حساسات الجوال، حسابات ومزامنة، ترتيب وتحديات.

## التشغيل والاختبار
- محلياً: `python -m http.server 8931 --directory pwa`
- اختبارات الحساب: `node --test tests/core.test.js`
- اختبار قواعد قاعدة البيانات: نفّذ `supabase/tests/rules.sql` في محرر SQL. النجاح رسالة خطأ نصها `ALL PASSED (rolled back)` ولا يبقى أي أثر.

## النشر
`git subtree push --prefix pwa origin gh-pages` ثم ارفع رقم `CACHE` في `pwa/sw.js` عند كل تحديث.

## إعدادات Supabase اليدوية (من لوحة التحكم)
- Authentication ← URL Configuration: ضع رابط التطبيق في Site URL وRedirect URLs.
- Authentication ← SMTP: أضف خادم بريد خاصاً (البريد الافتراضي لا يرسل إلا لأعضاء المشروع).
- Google وApple: فعّلهما في Authentication ← Providers فيظهر زرّاهما تلقائياً.

## النسخ الاحتياطي والاستعادة
الخطة المجانية لا توفّر نسخاً تُستعاد من اللوحة. خذ نسخة أسبوعية بأداة PostgreSQL (رابط الاتصال من زر Connect في اللوحة):

    pg_dump "<connection-string>" --data-only --schema=public --schema=auth -f backup-data.sql

للاستعادة: أنشئ مشروعاً جديداً، طبّق `supabase/migrations`، ثم `psql "<connection-string>" -f backup-data.sql`، ثم حدّث `pwa/js/config.js`.
صور الملفات الشخصية في Storage تُنسخ منفصلة. الخطة المدفوعة (Pro) تضيف نسخاً يومية تلقائية.
ملف النسخة يحوي بيانات شخصية: لا ترفعه إلى GitHub.

## حدود معروفة
- المتصفح يوقف حساس الحركة وGPS حين تنطفئ الشاشة.
- التحقق من الخطوات يقلل الغش ولا يمنعه: من يكتب برنامجاً يستطيع إرسال أرقام معقولة.
- لا إشعارات دفع بعد إغلاق التطبيق.
