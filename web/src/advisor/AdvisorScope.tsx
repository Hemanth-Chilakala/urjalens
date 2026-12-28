import { AlertTriangle } from "lucide-react";

/** What the Advisor will and will not do. */
export function AdvisorScope({ isTa }: { isTa: boolean }) {
  return (
    <section
      className="card"
      aria-labelledby="adv-scope-heading"
    >
      <header className="card-header">
        <div>
          <h2 id="adv-scope-heading">
            {isTa
              ? "இந்த ஆலோசகரின் வரம்பு & நேர்மை விதிகள்"
              : "What it will and will not do"}
          </h2>
          <p>
            {isTa
              ? "எதைச் செய்ய முடியும், எதை மறுக்கும்"
              : "The rules behind every answer"}
          </p>
        </div>
        <AlertTriangle size={16} aria-hidden="true" />
      </header>
      <div className="card-body">
        <ul className="adv-scope-list">
          <li>
            <strong>{isTa ? "தரவு ஆதாரம்:" : "Plant data only."}</strong>{" "}
            {isTa
              ? "மற்ற பக்கங்களில் உள்ள அதே ஆலை எண்களை மட்டுமே காட்டும்; தரவு இல்லாவிட்டால் வெளிப்படையாகச் சொல்லும்."
              : "It reads the same figures as the other pages. If one is missing, it says so."}
          </li>
          <li>
            <strong>{isTa ? "கேள்வியைப் புரிந்துகொள்ளும் விதம்:" : "How it reads a question."}</strong>{" "}
            {isTa
              ? "ஒரு சிறிய உரை வகைப்படுத்தி தலைப்பைத் தேர்வு செய்கிறது; நிலையான விதிகள் தயாரித்த பதிலைத் தேர்வு செய்கின்றன; எண்கள் ஆலைத் தரவிலிருந்து வருகின்றன. உறுதியில்லாதபோது எண் இல்லாமல் மூன்று கேள்விகளைக் காட்டி உங்களையே தேர்வு செய்யச் சொல்லும்."
              : "A small text classifier picks the topic and fixed rules pick a prepared answer; the figures come from the plant data. When it is not sure what you mean, it shows three questions to choose from, with no figure."}
          </li>
          <li>
            <strong>{isTa ? "பாதுகாப்பு முதலில்:" : "Safety first."}</strong>{" "}
            {isTa
              ? "ஆபத்து பற்றிய கேள்விக்கு ஒரே பதில்: நிறுத்துங்கள், ஆலை நடைமுறையைப் பின்பற்றுங்கள், பொறுப்பான மேற்பார்வையாளரைக் கேளுங்கள். அதனுடன் விலையோ எண்ணோ வராது."
              : "A question about a hazard gets one answer: stop, follow the site procedure and ask the responsible supervisor. No price or figure comes with it."}
          </li>
          <li>
            <strong>{isTa ? "ஆபத்து ≠ சேமிப்பு:" : "A risk is not a saving."}</strong>{" "}
            {isTa
              ? "டிமாண்ட் கட்டண ஆபத்து எப்போதும் சேமிப்பு வாய்ப்புகளிலிருந்து தனியாகவே காட்டப்படும்."
              : "Demand-charge risk is never added to the savings you could make."}
          </li>
          <li>
            <strong>{isTa ? "பாதுகாப்பு நிறுத்தம்:" : "No control."}</strong>{" "}
            {isTa
              ? "ஃபர்னஸ்/PLC கட்டுப்பாடு, பொது உரையாடல், சரிபார்க்கப்பட்ட CBAM சான்றிதழ் உரிமைகோரல்கள் மற்றும் தெளிவற்ற கேள்விகளை வெளிப்படையாக மறுக்கும்."
              : "It cannot operate the furnace. It turns down unclear or unrelated questions."}
          </li>
          <li>
            <strong>{isTa ? "பயனர் சோதனை:" : "Test mode."}</strong>{" "}
            {isTa
              ? "பயனர் சோதனை முறை முற்றிலும் உள்ளூரில் இயங்கும்; கற்பனை பயனர்கள் எதுவும் சேர்க்கப்படவில்லை."
              : "Times real people doing real tasks. It starts empty, and results stay in this browser until you export them."}
          </li>
        </ul>
      </div>
    </section>
  );
}
