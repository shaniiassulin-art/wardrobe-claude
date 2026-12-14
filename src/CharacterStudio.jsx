import { useEffect, useRef, useState } from "react";
import { ArrowClockwise, Check, Copy, DownloadSimple, ImageSquare, MagicWand, PaperPlaneTilt, Plus, SquaresFour, Trash, X } from "@phosphor-icons/react";
import { ImageLightbox } from "./ImageLightbox.jsx";
import { fileToUploadDataUrl, isImageFile } from "./image-files.js";
import { characterLookPrice } from "./prices.js";
import { boardFile, chatGPTPrompt, photoFiles, shareOrDownload } from "./chatgpt-handoff.js";

const LIMITS = { character: 4, products: 8, reference: 1 };
const CHARACTER_KEY = "studio-character";
const readCharacter = () => {
  try {
    const value = JSON.parse(localStorage.getItem(CHARACTER_KEY) || "[]");
    return Array.isArray(value) ? value.filter((photo) => photo?.name && photo?.url) : [];
  } catch { return []; }
};

// A look for the character: photos of her, photos of the clothing products and a
// reference photo for the angle, pose and hair go to the image model together.
// The result can then be corrected with notes, as many times as needed.
export function CharacterStudio({ wardrobeId }) {
  const headers = { "x-wardrobe-id": wardrobeId };
  // Photos of her are kept for next time
  const [photos, setPhotos] = useState(() => ({ character: readCharacter(), products: [], reference: [] }));
  const [uploading, setUploading] = useState(0);
  const [notes, setNotes] = useState("");
  const [extras, setExtras] = useState("");
  const [quality, setQuality] = useState("medium");
  // Where the picture is made: in ChatGPT (included in her subscription) or here (paid per picture)
  const [where, setWhere] = useState(() => { try { return localStorage.getItem("studio-where") === "site" ? "site" : "chatgpt"; } catch { return "chatgpt"; } });
  const chooseWhere = (value) => { setWhere(value); try { localStorage.setItem("studio-where", value); } catch { /* not kept */ } };
  // The photos as files, prepared ahead so sharing starts right on the tap (phones
  // allow the share sheet only straight after a tap)
  const [files, setFiles] = useState(null);
  const [handoff, setHandoff] = useState(""); // what was just done, shown to her
  // With products and a reference: keep the rest of the reference outfit, or only the products
  const [keepRest, setKeepRest] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sessions, setSessions] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [shownResult, setShownResult] = useState(null);
  const [fix, setFix] = useState("");
  const [zoom, setZoom] = useState(null);
  const resultRef = useRef(null);
  const open = sessions.find((session) => session.id === openId) || null;
  const result = open ? (open.results.find((entry) => entry.id === shownResult) || open.results[0]) : null;

  useEffect(() => {
    try { localStorage.setItem(CHARACTER_KEY, JSON.stringify(photos.character)); } catch { /* not kept */ }
  }, [photos.character]);

  useEffect(() => {
    let alive = true;
    fetch("/api/import/studio", { headers })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (alive && Array.isArray(data?.sessions)) setSessions(data.sessions); })
      .catch(() => {});
    return () => { alive = false; };
  }, [wardrobeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addPhotos = async (role, fileList) => {
    const files = [...(fileList || [])].filter(isImageFile).slice(0, LIMITS[role] - (role === "reference" ? 0 : photos[role].length));
    if (!files.length) return;
    setError("");
    setUploading((value) => value + files.length);
    for (const file of files) {
      try {
        const imageDataUrl = await fileToUploadDataUrl(file, 1600, 0.88);
        const res = await fetch("/api/import/studio/upload", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ imageDataUrl }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "לא ניתן להעלות את התמונה");
        setPhotos((current) => ({ ...current, [role]: role === "reference" ? [data] : [...current[role], data].slice(0, LIMITS[role]) }));
      } catch (err) {
        setError(err.message);
      } finally {
        setUploading((value) => value - 1);
      }
    }
  };
  const removePhoto = (role, name) => setPhotos((current) => ({ ...current, [role]: current[role].filter((photo) => photo.name !== name) }));

  const remember = (session) => {
    setSessions((current) => [session, ...current.filter((entry) => entry.id !== session.id)]);
    setOpenId(session.id);
    setShownResult(session.results[0]?.id || null);
    requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/import/studio/generate", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          character: photos.character.map((photo) => photo.name),
          products: photos.products.map((photo) => ({ name: photo.name, note: photo.note || "" })),
          reference: photos.reference[0]?.name || null,
          notes,
          extras,
          quality,
          keepReferenceOutfit: keepRest,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "לא ניתן ליצור את התמונה כרגע");
      remember(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revise = async () => {
    if (!open || !fix.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/import/studio/${open.id}/revise`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ notes: fix, quality, fromResultId: result?.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "לא ניתן לתקן את התמונה כרגע");
      setFix("");
      remember(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Save the picture: on a phone the share sheet offers "Save Image" (to the
  // photo gallery); elsewhere it downloads as a file
  const [saving, setSaving] = useState(false);
  const saveImage = async (entry) => {
    setSaving(true);
    try {
      const blob = await (await fetch(entry.url)).blob();
      const file = new File([blob], `look-${entry.createdAt.slice(0, 10)}.png`, { type: blob.type || "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch((err) => { if (err?.name !== "AbortError") throw err; });
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      }
    } catch {
      setError("לא ניתן לשמור את התמונה כרגע");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (session) => {
    if (!window.confirm("למחוק את הלוק הזה ואת כל הגרסאות שלו?")) return;
    setSessions((current) => current.filter((entry) => entry.id !== session.id));
    if (openId === session.id) setOpenId(null);
    await fetch(`/api/import/studio/${session.id}`, { method: "DELETE", headers }).catch(() => {});
  };

  // Start a new look: same photos of her, new clothes and reference
  const startNew = () => {
    setOpenId(null);
    setPhotos((current) => ({ ...current, products: [], reference: [] }));
    setNotes("");
    setExtras("");
    setFix("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const photoKey = [...photos.character, ...photos.products, ...photos.reference].map((photo) => photo.name).join(",");
  useEffect(() => {
    setFiles(null);
    setHandoff("");
    if (where !== "chatgpt" || !photoKey) return undefined;
    let alive = true;
    photoFiles(photos).then((list) => alive && setFiles(list)).catch(() => {});
    return () => { alive = false; };
  }, [photoKey, where]); // eslint-disable-line react-hooks/exhaustive-deps

  const promptText = () => chatGPTPrompt(photos, { notes, extras, keepRest });
  const copyText = async () => {
    try { await navigator.clipboard.writeText(promptText()); return true; } catch { return false; }
  };
  // One tap: the text goes to the clipboard and the photos to the share sheet
  const sendToChatGPT = async () => {
    setError("");
    const copied = copyText();
    const outcome = await shareOrDownload(files);
    setHandoff((await copied) ? (outcome === "shared" ? "sent" : outcome === "cancelled" ? "copied" : "downloaded") : "nocopy");
  };
  const sendBoard = async () => {
    setError("");
    try {
      const board = await boardFile(photos);
      const copied = await copyText();
      const outcome = await shareOrDownload([board]);
      setHandoff(copied ? (outcome === "shared" ? "sent" : "downloaded") : "nocopy");
    } catch {
      setError("לא ניתן להכין את התמונה כרגע");
    }
  };

  const imageCount = photos.character.length + photos.products.length + photos.reference.length;
  // Clothes come from the product photos, the reference photo, or both
  const ready = photos.character.length > 0 && (photos.products.length > 0 || photos.reference.length > 0) && !uploading;

  const picker = (role, title, hint) => (
    <section className="studio-section" aria-label={title}>
      <div className="studio-section__head">
        <h3>{title}</h3>
        <small>{role === "reference" ? "תמונה אחת" : `עד ${LIMITS[role]} תמונות`}</small>
      </div>
      <p className="studio-section__hint">{hint}</p>
      <div className={`studio-photos${role === "products" ? " is-rows" : ""}`}>
        {photos[role].map((photo) => (
          <div key={photo.name} className={role === "products" ? "studio-product" : "studio-photo"}>
            {role === "products" ? (
              <>
                <div className="studio-photo">
                  <button type="button" className="studio-photo__img" onClick={() => setZoom({ src: photo.url, alt: photo.note || title })} aria-label={`הגדלת ${title}`}>
                    <img src={photo.url} alt="" loading="lazy" decoding="async" />
                  </button>
                  <button type="button" className="studio-photo__remove" onClick={() => removePhoto(role, photo.name)} aria-label="הסרת התמונה" disabled={busy}><X size={12} weight="bold" /></button>
                </div>
                <label className="studio-product__note">
                  <span>איזה פריט מהתמונה?</span>
                  <input className="lb-input" value={photo.note || ""} disabled={busy} maxLength={200} onChange={(event) => setPhotos((current) => ({ ...current, products: current.products.map((entry) => (entry.name === photo.name ? { ...entry, note: event.target.value } : entry)) }))} placeholder="למשל: רק הנעליים, החולצה הלבנה, המעיל בלי החגורה" />
                </label>
              </>
            ) : (
              <>
            <button type="button" className="studio-photo__img" onClick={() => setZoom({ src: photo.url, alt: title })} aria-label={`הגדלת ${title}`}>
              <img src={photo.url} alt="" loading="lazy" decoding="async" />
            </button>
            <button type="button" className="studio-photo__remove" onClick={() => removePhoto(role, photo.name)} aria-label="הסרת התמונה" disabled={busy}><X size={12} weight="bold" /></button>
              </>
            )}
          </div>
        ))}
        {(role === "reference" || photos[role].length < LIMITS[role]) && (
          <label className={`studio-photo studio-photo--add${busy ? " is-disabled" : ""}`}>
            <input type="file" accept="image/*" multiple={role !== "reference"} hidden disabled={busy} onChange={(event) => { addPhotos(role, event.target.files); event.target.value = ""; }} />
            {role === "reference" && photos.reference.length ? <ArrowClockwise size={20} aria-hidden="true" /> : <Plus size={20} aria-hidden="true" />}
            <span>{role === "reference" && photos.reference.length ? "החלפה" : "הוספה"}</span>
          </label>
        )}
      </div>
    </section>
  );

  return (
    <section className="studio" aria-label="לוק לדמות">
      <div className="studio__intro">
        <h2>לוק לדמות</h2>
        <p>תמונות של הדמות, תמונות של הבגדים ותמונת רפרנס לזווית, לפוזה ולשיער. ה-AI ירכיב מהן תמונה אחת של הדמות בבגדים.</p>
      </div>

      <div className="studio-form">
        {picker("character", "הדמות", "תמונה ראשונה: הפנים מקרוב, ברורות ומוארות. אחריה תמונות גוף. כיתובים, חיצים ומסגרות בתמונות לא ייכנסו לתוצאה.")}
        {picker("products", "בגדים להחלפה", "תמונה לכל מוצר, רצוי על רקע נקי. כל מוצר מחליף רק את הפריט המקביל בתמונת הרפרנס, למשל נעליים מחליפות רק את הנעליים. בלי מוצרים, הדמות תלבש את הלוק מתמונת הרפרנס.")}
        {picker("reference", "תמונת רפרנס", "הזווית, הפוזה, השיער, האווירה והלוק שאת רוצה.")}

        {photos.products.length > 0 && photos.reference.length > 0 && (
          <div className="studio-quality">
            <span>שאר הבגדים מתמונת הרפרנס</span>
            <div className="styling-choice__options" role="radiogroup" aria-label="שאר הבגדים מתמונת הרפרנס">
              {[[true, "להשאיר"], [false, "רק מה שהעליתי"]].map(([value, label]) => (
                <button key={label} type="button" role="radio" aria-checked={keepRest === value} className={keepRest === value ? "is-on" : ""} onClick={() => setKeepRest(value)} disabled={busy}>{label}</button>
              ))}
            </div>
            <small className="studio-quality__hint">{keepRest ? "כל בגד שהעלית מחליף רק את הפריט המקביל ברפרנס, והשאר נשאר כמו ברפרנס." : "מהרפרנס נלקחים רק הזווית, הפוזה, השיער והאווירה. הדמות לובשת רק את מה שהעלית."}</small>
          </div>
        )}

        <label className="studio-notes">
          <span>תוספות <small>אופציונלי</small></span>
          <textarea className="lb-input" rows={2} value={extras} disabled={busy} onChange={(event) => setExtras(event.target.value)} placeholder="למשל: שיער אסוף, תיק חום, עגילי זהב" />
          <small className="studio-quality__hint">מה שכתוב כאן גובר על תמונת הרפרנס. אם כתבת תיק או שיער, הם לא יילקחו מהרפרנס.</small>
        </label>

        <label className="studio-notes">
          <span>הערות <small>אופציונלי</small></span>
          <textarea className="lb-input" rows={3} value={notes} disabled={busy} onChange={(event) => setNotes(event.target.value)} placeholder="למשל: החצאית באורך מידי, החולצה בתוך המכנסיים" />
        </label>

        <div className="studio-quality">
          <span>איפה ליצור</span>
          <div className="styling-choice__options" role="radiogroup" aria-label="איפה ליצור את התמונה">
            {[["chatgpt", "ב-ChatGPT", "כלול במנוי"], ["site", "כאן באתר", "בתשלום"]].map(([value, label, sub]) => (
              <button key={value} type="button" role="radio" aria-checked={where === value} className={where === value ? "is-on" : ""} onClick={() => chooseWhere(value)} disabled={busy}>
                {label} <small>{sub}</small>
              </button>
            ))}
          </div>
        </div>

        {where === "site" && (
          <div className="studio-quality">
            <span>איכות</span>
            <div className="styling-choice__options" role="radiogroup" aria-label="איכות התמונה">
              {[["medium", "בינונית"], ["high", "גבוהה"]].map(([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={quality === value} className={quality === value ? "is-on" : ""} onClick={() => setQuality(value)} disabled={busy}>
                  {label} <small>{characterLookPrice(value, imageCount || 3)}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        {error && <p className="lb-error" role="alert">{error}</p>}
        {where === "site" ? (
          <button type="button" className="studio-go" disabled={!ready || busy} onClick={generate}>
            {busy && !open ? <ArrowClockwise size={16} className="spin" aria-hidden="true" /> : <MagicWand size={16} aria-hidden="true" />}
            {uploading ? "מעלה תמונות..." : busy && !open ? "יוצר תמונה, זה לוקח כדקה-שתיים..." : "יצירת התמונה"}
          </button>
        ) : (
          <div className="studio-handoff">
            <button type="button" className="studio-go" disabled={!ready || !files} onClick={sendToChatGPT}>
              <PaperPlaneTilt size={16} aria-hidden="true" />
              {uploading ? "מעלה תמונות..." : ready && !files ? "מכין את התמונות..." : "שליחה ל-ChatGPT"}
            </button>
            {handoff ? (
              <p className={`studio-handoff__done${handoff === "nocopy" ? " is-warn" : ""}`} role="status">
                {handoff === "sent" && <><Check size={14} aria-hidden="true" /> התמונות נשלחו והטקסט הועתק. ב-ChatGPT הדביקי את הטקסט בהודעה ושלחי.</>}
                {handoff === "copied" && <><Check size={14} aria-hidden="true" /> הטקסט הועתק. אפשר לשלוח את התמונות שוב כשתרצי.</>}
                {handoff === "downloaded" && <><Check size={14} aria-hidden="true" /> התמונות ירדו למכשיר והטקסט הועתק. צרפי אותן ב-ChatGPT לפי המספרים והדביקי את הטקסט.</>}
                {handoff === "nocopy" && <>לא הצלחתי להעתיק את הטקסט. לחצי "העתקת הטקסט".</>}
              </p>
            ) : (
              <p className="studio-missing">בוחרים ChatGPT בחלון השיתוף, ואז מדביקים את הטקסט שהועתק בהודעה. התמונות ממוספרות לפי הסדר.</p>
            )}
            <div className="studio-handoff__more">
              <button type="button" className="wardrobe-filters__toggle" disabled={!ready} onClick={async () => setHandoff((await copyText()) ? "copied" : "nocopy")}>
                <Copy size={14} aria-hidden="true" /> העתקת הטקסט
              </button>
              <button type="button" className="wardrobe-filters__toggle" disabled={!ready} onClick={sendBoard}>
                <SquaresFour size={14} aria-hidden="true" /> תמונה אחת עם הכל
              </button>
            </div>
          </div>
        )}
        {!ready && !uploading && <p className="studio-missing">{!photos.character.length ? "חסרה תמונה של הדמות" : "חסרה תמונת רפרנס או תמונה של בגד"}</p>}
        {ready && !busy && (
          <p className="studio-missing">
            {!photos.reference.length ? "בלי תמונת רפרנס: הדמות בבגדים שהעלית, ברקע פשוט"
              : !photos.products.length ? "הדמות תלבש את הלוק מתמונת הרפרנס. שינויים אפשר לכתוב בהערות"
              : keepRest ? "הלוק מתמונת הרפרנס, עם הבגדים שהעלית במקום הפריטים המקבילים" : "רק הבגדים שהעלית, בפוזה ובאווירה של תמונת הרפרנס"}
          </p>
        )}
      </div>

      {open && result && (
        <section className="studio-result" ref={resultRef} aria-label="התוצאה">
          <div className="studio-section__head">
            <h3>התוצאה</h3>
            <button type="button" className="wardrobe-filters__toggle" onClick={startNew} disabled={busy}><Plus size={14} aria-hidden="true" /> לוק חדש</button>
          </div>
          <button type="button" className="studio-result__img" onClick={() => setZoom({ images: open.results.map((entry) => ({ src: entry.url, alt: entry.note || "התוצאה" })), start: open.results.indexOf(result) })} aria-label="הגדלת התמונה">
            <img src={result.url} alt="הדמות בלוק" />
          </button>
          <button type="button" className="wardrobe-filters__toggle studio-save" onClick={() => saveImage(result)} disabled={saving}>
            <DownloadSimple size={15} aria-hidden="true" /> {saving ? "שומר..." : "שמירה לגלריה"}
          </button>
          {result.note && <p className="studio-result__note">תיקון: {result.note}</p>}
          {open.results.length > 1 && (
            <div className="studio-versions" role="group" aria-label="גרסאות">
              {open.results.map((entry, index) => (
                <button key={entry.id} type="button" className={`studio-version${entry.id === result.id ? " is-on" : ""}`} onClick={() => setShownResult(entry.id)} aria-label={`גרסה ${open.results.length - index}`}>
                  <img src={entry.url} alt="" loading="lazy" decoding="async" />
                  <small>{open.results.length - index}</small>
                </button>
              ))}
            </div>
          )}
          <label className="studio-notes">
            <span>הערות לתיקון</span>
            <textarea className="lb-input" rows={3} value={fix} disabled={busy} onChange={(event) => setFix(event.target.value)} placeholder="מה לשנות? למשל: המכנסיים ארוכים יותר, הפנים יותר דומים לתמונות שלי, בלי תיק" />
          </label>
          <button type="button" className="studio-go" disabled={!fix.trim() || busy} onClick={revise}>
            {busy ? <ArrowClockwise size={16} className="spin" aria-hidden="true" /> : <MagicWand size={16} aria-hidden="true" />}
            {busy ? "מתקן, זה לוקח כדקה-שתיים..." : `תיקון · ${characterLookPrice(quality, imageCount + 1)}`}
          </button>
          <p className="studio-missing">התיקון מתחיל מהגרסה שמוצגת עכשיו.</p>
        </section>
      )}

      {sessions.length > 0 && (
        <section className="studio-history" aria-label="לוקים קודמים">
          <h3>לוקים קודמים</h3>
          <div className="studio-history__grid">
            {sessions.map((session) => (
              <div key={session.id} className={`studio-history__item${session.id === openId ? " is-on" : ""}`}>
                <button type="button" className="studio-history__img" onClick={() => { setOpenId(session.id); setShownResult(null); setPhotos((current) => ({ ...current, products: session.inputs.products.map((photo) => ({ ...photo, note: session.productNotes?.[photo.name] || "" })), reference: session.inputs.reference, character: session.inputs.character })); setNotes(session.notes || ""); requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })); }} aria-label="פתיחת הלוק">
                  <img src={session.results[0]?.url} alt="" loading="lazy" decoding="async" />
                  {session.results.length > 1 && <small>{session.results.length} גרסאות</small>}
                </button>
                <button type="button" className="studio-history__delete" onClick={() => remove(session)} aria-label="מחיקת הלוק" disabled={busy}><Trash size={13} /></button>
              </div>
            ))}
          </div>
        </section>
      )}

      {!sessions.length && !open && (
        <p className="studio-empty"><ImageSquare size={16} aria-hidden="true" /> הלוקים שתיצרי יישמרו כאן.</p>
      )}

      {zoom && <ImageLightbox src={zoom.src} alt={zoom.alt} images={zoom.images} startIndex={zoom.start || 0} onClose={() => setZoom(null)} />}
    </section>
  );
}
