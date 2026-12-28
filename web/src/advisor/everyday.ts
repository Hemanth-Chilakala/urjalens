/**
 * Everyday words met in ordinary questions about hours, prices and heats, collected from the written
 * question lists in `training/`, without any word that could describe a fault. A question about running
 * that holds two or more words from outside this list, and outside the plant words the Advisor reads,
 * may be telling of a danger: see `unreadWords` in guards.ts.
 */
export const EVERYDAY_WORDS: ReadonlySet<string> = new Set(
  (
    "men pik uses exactly milti aakhri aana aarambikanum aarambikkanum aarambikum achchhi active add adhe adutha advice advise agle agli aiyum " +
    "aja alavu among andar anyone applies apply apram as ate available back badalne badly bands banega barabar " +
    "bargain basic batao because below better bhi board call card cast chahie chahiye chal chala chalana chalane " +
    "chalani chalaun chalaye chalayein chalu champion change check chhoot choosing come compare consumers " +
    "consumption correct count cover daalte dam day days dearer dearest deliver der details difference different " +
    "differently dikkat din discount discounted doing done dono dopahar dragged drew during easy eater economical " +
    "edhu edutha eduthuchu eduthudhu ek eka ella ellam endha equal ethana everything explain factor fark few fewer " +
    "find fine flagged follow gave gaya ghante ghatiya give giving going guzzler haal hafte hain happened happens " +
    "har hardest heaviest heavy heet hisaab ho hoga hogi home honge hota hoti hua hui humara hung idea ideal " +
    "illaama indha industry inefficient isa jayenge kaalai kaalaila kaam kaisa kammiya kanakkula kar karein karna " +
    "karni karte kattanuma kaun kaunsa kaunsi kedaikum keeping khatam kis kitni koodathu korancha korayaama korayum " +
    "korayuma kuch kudadhu kulla kum kuraiyum kuraiyura kyon kyu lagana lagayein lagega lagta lay layum le leanest " +
    "leave len li limits lined list liye long longer look lose loss lunch maal maatha machines madhyanam mahangi " +
    "mal mattum meet minimum moment moved moving mudikka naal nae nahi nahin nalladha nalladhu namaku naye ne " +
    "needed nilamai normal nov nu number numbers oda odd odina opening optimal option ore oru ot other ovartaim " +
    "overtime ovvoru padega padegi pahli part past pathi pay paying pe pehli per percent percentage perfectly " +
    "performing pf podalama podanum podradhuku poiduchu poora possible pota potrukinga potta pottal prati premium " +
    "prevents proposed proud pudhu put quantity raha rahega rahi rakhe rakhte ran rank rat reactive reason recap " +
    "recommended rendu report resume ret risk ruki rupai sa saari saayangaalam saayangalam sab sahi sakta sakte " +
    "samjhao sari sariyana sat second sensible set shaam sham share shipht shortest show shuru si since sirf six " +
    "skip skipped slab slow slowest smart sollura somvar spent split state subah suggest suit suits summary switch " +
    "taaki tak tan tangedco target terms thaane thavirkanum theek their thevaiya thi thik thingakizhamai things " +
    "third through tonnage took total um urukkuna us user usual utna utne va vaaram vaikka valid vechirukeenga " +
    "vechudhu velai versus vidalama wahi waited wale wali wallet waqt waste wasted wasteful wat wen went window " +
    "wise within work yaaru yerum yunit ஃபேக்டர் அடங்குமா அதே அவர் ஆரம்பம் இயக்க இயக்குவது இரண்டு இரவில் இல்லாத " +
    "ஊற்று எடுத்த எடுத்தது எப்ப எவை எவ்ளோ ஏதாவது ஒன்றா ஓடியது ஓட்டக் ஓட்டலாமா ஓட்டினால் ஓட்டுவது ஓவர்டைம் கடைசி " +
    "கட்டண கட்டணத் கட்டணமா கட்டணமும் கட்டணம் கட்டுகிறோம் கணக்கில் குறையுமா சதவீதம் சாயங்காலம் சீப் ஜாஸ்தி டைம் " +
    "திங்கட்கிழமை நடத்தினால் நடந்ததா நடந்தது நாளின் நிலவரம் நீண்ட நீளுமா நைட்ல பயன்படுத்தவில்லை பரவாயில்லையா " +
    "பிடித்த பிறகு புதிய மாறுமா மாற்ற மாற்றினால் முழு முழுவதும் லாபமா விகிதம் வித்தியாசம் வேலை வைக்கவில்லை " +
    "வைத்திருக்கிறீர்கள் "
  ).trim().split(" "),
);
