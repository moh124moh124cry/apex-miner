// Summary, daily rule, badge, no badge. Rates apply to the current balance.
const copy = {
 en: 'Every 7 days, remaining mining points → Verified Points|Any one recorded activity per 24h from KYC completion|Green Badge|No badge',
 ar: 'كل 7 أيام يتحول جزء من رصيد التعدين المتبقي إلى نقاط متحقق منها|يكفي أي نشاط مسجّل في كل 24 ساعة من إتمام العضوية|باج أخضر|بدون باج',
 zh: '每7天将剩余挖矿积分的一部分转为已验证积分|从完成KYC起每24小时任意一次有记录的活动|绿徽章|无徽章',
 hi: 'हर 7 दिन शेष माइनिंग अंक → सत्यापित अंक|KYC पूरा होने से हर 24 घंटे में कोई एक दर्ज गतिविधि|हरा बैज|बिना बैज',
 es: 'Cada 7 días, saldo de minería restante → puntos verificados|Una actividad registrada cada 24 h desde que completes KYC|Insignia verde|Sin insignia',
 fr: 'Tous les 7 jours, solde de minage restant → points vérifiés|Une activité enregistrée par tranche de 24 h après validation KYC|Badge vert|Sans badge',
 bn: 'প্রতি ৭ দিনে অবশিষ্ট মাইনিং পয়েন্ট → যাচাইকৃত পয়েন্ট|KYC সম্পন্ন হওয়ার পর প্রতি ২৪ ঘণ্টায় যেকোনো একটি নথিভুক্ত কার্যক্রম|সবুজ ব্যাজ|ব্যাজ নেই',
 pt: 'A cada 7 dias, saldo restante da mineração → pontos verificados|Uma atividade registrada a cada 24 h desde a conclusão do KYC|Selo verde|Sem selo',
 id: 'Tiap 7 hari, sisa poin penambangan → poin terverifikasi|Satu aktivitas tercatat setiap 24 jam sejak KYC selesai|Lencana hijau|Tanpa lencana',
 ur: 'ہر 7 دن بعد باقی مائننگ پوائنٹس کا حصہ تصدیق شدہ پوائنٹس میں تبدیل ہوتا ہے|KYC مکمل ہونے سے ہر 24 گھنٹے میں کوئی ایک درج شدہ سرگرمی|سبز بیج|بغیر بیج',
 ru: 'Каждые 7 дней остаток баллов майнинга → подтверждённые баллы|Одно учтённое действие за каждые 24 часа с завершения KYC|Зелёный значок|Без значка',
 de: 'Alle 7 Tage verbleibende Mining-Punkte → verifizierte Punkte|Eine erfasste Aktivität je 24 Stunden ab KYC-Abschluss|Grünes Abzeichen|Ohne Abzeichen',
 ja: '7日ごとにマイニング残高の一部を認証済みポイントに変換|KYC完了から24時間ごとに記録された活動が1回あれば対象|緑のバッジ|バッジなし',
 mr: 'दर ७ दिवसांनी उरलेले मायनिंग गुण → सत्यापित गुण|KYC पूर्ण झाल्यापासून दर २४ तासांत कोणतीही एक नोंदलेली कृती|हिरवा बॅज|बॅज नाही',
 vi: 'Mỗi 7 ngày, điểm đào còn lại → điểm đã xác minh|Một hoạt động được ghi nhận mỗi 24 giờ kể từ khi hoàn tất KYC|Huy hiệu xanh lá|Không huy hiệu',
 te: 'ప్రతి 7 రోజులకు మిగిలిన మైనింగ్ పాయింట్లు → ధృవీకరించిన పాయింట్లు|KYC పూర్తయినప్పటి నుంచి ప్రతి 24 గంటలకు ఏదైనా ఒక నమోదైన చర్య|ఆకుపచ్చ బ్యాడ్జ్|బ్యాడ్జ్ లేదు',
 sw: 'Kila siku 7, salio la uchimbaji → pointi zilizothibitishwa|Shughuli moja iliyorekodiwa kila saa 24 tangu kukamilisha KYC|Beji ya kijani|Bila beji',
 ha: 'Kowane kwana 7, ragowar maki na haƙa → maki da aka tabbatar|Aiki ɗaya da aka rubuta a kowane awa 24 bayan kammala KYC|Lambar kore|Babu lamba',
 tr: 'Her 7 günde kalan madencilik puanları → doğrulanmış puanlar|KYC tamamlandıktan sonra her 24 saatte bir kayıtlı etkinlik|Yeşil rozet|Rozetsiz',
 pa: 'ਹਰ 7 ਦਿਨਾਂ ਵਿੱਚ ਬਾਕੀ ਮਾਈਨਿੰਗ ਅੰਕ → ਤਸਦੀਕਸ਼ੁਦਾ ਅੰਕ|KYC ਪੂਰਾ ਹੋਣ ਤੋਂ ਹਰ 24 ਘੰਟਿਆਂ ਵਿੱਚ ਕੋਈ ਇੱਕ ਦਰਜ ਗਤੀਵਿਧੀ|ਹਰਾ ਬੈਜ|ਬਿਨਾਂ ਬੈਜ',
 tl: 'Bawat 7 araw, natitirang mining points → beripikadong puntos|Isang naitalang aktibidad bawat 24 oras mula sa pagkumpleto ng KYC|Berdeng badge|Walang badge',
 ta: '7 நாட்களுக்கு ஒருமுறை மீதமுள்ள மைனிங் புள்ளிகள் → சரிபார்த்த புள்ளிகள்|KYC முடிந்ததிலிருந்து 24 மணி நேரத்திற்கு ஒரு பதிவான செயல் போதும்|பச்சை பேட்ஜ்|பேட்ஜ் இல்லை',
 fa: 'هر ۷ روز بخشی از مانده امتیاز استخراج به امتیاز تأییدشده تبدیل می‌شود|یک فعالیت ثبت‌شده در هر ۲۴ ساعت از زمان تکمیل KYC|نشان سبز|بدون نشان',
 ko: '7일마다 남은 채굴 포인트 일부를 인증 포인트로 전환|KYC 완료 시점부터 24시간마다 기록된 활동 1회|녹색 배지|배지 없음',
 am: 'በየ 7 ቀናት ቀሪ የማዕድን ነጥቦች → የተረጋገጡ ነጥቦች|KYC ከተጠናቀቀበት ጊዜ ጀምሮ በየ 24 ሰዓቱ አንድ የተመዘገበ እንቅስቃሴ|አረንጓዴ ምልክት|ያለ ምልክት',
 th: 'ทุก 7 วัน คะแนนขุดคงเหลือ → คะแนนที่ยืนยันแล้ว|ทำกิจกรรมใดก็ได้ที่มีการบันทึกหนึ่งครั้งทุก 24 ชั่วโมงหลังผ่าน KYC|ป้ายเขียว|ไม่มีป้าย',
 jv: 'Saben 7 dina, sisa poin tambang → poin sing wis diverifikasi|Siji kegiatan kacathet saben 24 jam wiwit KYC rampung|Lencana ijo|Tanpa lencana',
 it: 'Ogni 7 giorni, saldo di mining residuo → punti verificati|Una qualsiasi attività registrata ogni 24 ore dal completamento del KYC|Badge verde|Senza badge',
 gu: 'દર 7 દિવસે બાકીના માઇનિંગ પોઇન્ટ → ચકાસેલા પોઇન્ટ|KYC પૂર્ણ થયા પછી દર 24 કલાકમાં કોઈ એક નોંધાયેલી પ્રવૃત્તિ|લીલો બેજ|બેજ વગર',
 kn: 'ಪ್ರತಿ 7 ದಿನಗಳಿಗೆ ಉಳಿದ ಮೈನಿಂಗ್ ಅಂಕಗಳು → ಪರಿಶೀಲಿಸಿದ ಅಂಕಗಳು|KYC ಮುಗಿದ ನಂತರ ಪ್ರತಿ 24 ಗಂಟೆಗೆ ಯಾವುದೇ ಒಂದು ದಾಖಲಾದ ಚಟುವಟಿಕೆ|ಹಸಿರು ಬ್ಯಾಡ್ಜ್|ಬ್ಯಾಡ್ಜ್ ಇಲ್ಲ',
 mn: '7 хоног тутам олборлолтын үлдэгдэл оноо → баталгаажсан оноо|KYC дууссанаас хойш 24 цаг тутам бүртгэгдсэн нэг үйлдэл|Ногоон тэмдэг|Тэмдэггүй',
 tw: 'Nnanson biara, mining nsɛntitiriw a aka → nsɛntitiriw a wɔagye atom|Efi bere a wowiee KYC no, dwumadi biara a wɔakyerɛw ato hɔ pɛnkoro wɔ nnɔnhwerew 24 biara mu|Abɔso ahabammono|Abɔso nni hɔ',
};

export default function WeeklyPoints({language, week, badge}) {
 const [title, rule, green, standard] = (copy[language] || copy.en).split('|');
 const due = new Date(week.due);
 if (!Number.isFinite(+due)) return null;
 return <section className="my-3 rounded-xl border border-indigo-400/30 bg-indigo-950/50 p-3 text-xs leading-5 text-slate-200">
   <h3 className="font-bold text-amber-300">{title}</h3>
   <p>{rule}</p>
   <table className="my-1 w-full text-center">
     <thead><tr><td/><th dir="ltr">7/7</th><th dir="ltr">0–6/7</th></tr></thead>
     <tbody>{[green,standard].map((name,i)=><tr key={name} className={badge===(i===0)?'text-emerald-300':''}>
       <th className="text-start">{name}</th><td>{i===0?'30%':'15%'}</td><td>{i===0?'15%':'5%'}</td>
     </tr>)}</tbody>
   </table>
   <div className="flex flex-wrap justify-between gap-1 text-cyan-200">
    <bdi dir="ltr">✓ {week.days}/7</bdi>
    <time dateTime={week.due} dir="ltr">⏱ {due.toISOString().slice(0,19).replace('T',' ')} UTC</time>
   </div>
 </section>;
}
