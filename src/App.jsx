import React, { useState } from "react";

// ---------- design tokens ----------
const C = {
  bg: "#0B1220",
  bgPanel: "#111B2E",
  bgPanelAlt: "#0E1626",
  line: "#22304A",
  text: "#E7ECF5",
  textDim: "#8FA0BE",
  textFaint: "#5B6C8C",
  amber: "#E8A23D",
  teal: "#4FC3B0",
  amberSoft: "rgba(232,162,61,0.14)",
  tealSoft: "rgba(79,195,176,0.14)",
  danger: "#E2665A",
};

const FONT_DISPLAY = "'Newsreader', Georgia, serif";
const FONT_BODY = "'Inter', system-ui, sans-serif";
const FONT_MONO = "'IBM Plex Mono', monospace";

// ---------- Gemini API helper (uses your own free API key) ----------
async function askClaude(apiKey, system, userText, { json = true } = {}) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: system }] },
        contents: [{ parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.7 },
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`API error (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || "")
    .join("\n")
    .trim();
  if (!text) throw new Error("Empty response from model — try again.");
  if (!json) return text;
  const cleaned = text.replace(/```json|```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error("Could not parse model response as JSON");
  }
}

const PROFILE_SYSTEM = `You extract a structured learner profile from a free-text goal description.
Return ONLY JSON, no prose, matching exactly:
{"goal": string, "interests": string[], "experienceLevel": "beginner"|"intermediate"|"advanced", "completedTopics": string[]}
Infer sensibly from context. If experience level is unclear, infer from the language used. Keep interests to 2-5 short items.`;

const PATH_SYSTEM = `You are a curriculum designer. Given a learner profile (and optionally prior path + feedback),
generate a personalized learning roadmap of 6-9 milestones.
Return ONLY JSON matching exactly:
{
  "title": string,
  "milestones": [
    {
      "id": string (short slug, unique),
      "title": string,
      "type": "course"|"project"|"assessment",
      "prerequisites": string[] (ids of other milestones, [] if none),
      "estTime": string (e.g. "2 weeks"),
      "why": string (1 sentence, personalized to THIS learner's stated goal/interests/level)
    }
  ]
}
Order milestones so prerequisites always appear earlier or with lower topological depth. Make it a real sequenced
path (a DAG), not a flat list — most milestones should depend on at least one earlier one. Ground course/project
names in real, well-known technologies or curricula for the domain implied by the goal.`;

const EXPLAIN_SYSTEM = `You are a friendly learning advisor. The user is asking a follow-up question about their
personalized learning path. Answer in 2-4 sentences, conversational, specific to their profile and the path
milestone(s) in question. Do not return JSON — plain text only.`;

function layoutMilestones(milestones) {
  const depth = {};
  const idIndex = Object.fromEntries(milestones.map((m) => [m.id, m]));
  function getDepth(id, seen = new Set()) {
    if (depth[id] !== undefined) return depth[id];
    if (seen.has(id)) return 0;
    seen.add(id);
    const m = idIndex[id];
    if (!m || !m.prerequisites || m.prerequisites.length === 0) {
      depth[id] = 0;
      return 0;
    }
    const d = 1 + Math.max(...m.prerequisites.map((p) => getDepth(p, seen)));
    depth[id] = d;
    return d;
  }
  milestones.forEach((m) => getDepth(m.id));
  const byDepth = {};
  milestones.forEach((m) => {
    const d = depth[m.id];
    byDepth[d] = byDepth[d] || [];
    byDepth[d].push(m.id);
  });
  const colWidth = 210;
  const rowHeight = 118;
  const pos = {};
  Object.keys(byDepth)
    .map(Number)
    .sort((a, b) => a - b)
    .forEach((d) => {
      byDepth[d].forEach((id, i) => {
        pos[id] = { x: 60 + d * colWidth, y: 50 + i * rowHeight };
      });
    });
  const maxDepth = Math.max(0, ...Object.values(depth));
  const maxRows = Math.max(...Object.values(byDepth).map((a) => a.length));
  return { pos, width: 60 + (maxDepth + 1) * colWidth, height: 50 + maxRows * rowHeight + 40 };
}

const TYPE_META = {
  course: { label: "Course", color: C.teal },
  project: { label: "Project", color: C.amber },
  assessment: { label: "Assessment", color: "#B58AE0" },
};

export default function App() {
  const [apiKey, setApiKey] = useState(
    localStorage.getItem("claude_api_key") || import.meta.env.VITE_GEMINI_API_KEY || ""
  );
  const [keyInput, setKeyInput] = useState("");
  const [stage, setStage] = useState("intake");
  const [goalText, setGoalText] = useState("");
  const [profile, setProfile] = useState(null);
  const [path, setPath] = useState(null);
  const [statusById, setStatusById] = useState({});
  const [selected, setSelected] = useState(null);
  const [qa, setQa] = useState({});
  const [qInput, setQInput] = useState("");
  const [qLoading, setQLoading] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [regenLoading, setRegenLoading] = useState(false);
  const [error, setError] = useState("");

  const examplePrompts = [
    "I know basic Python and want to become a machine learning engineer within 6 months",
    "I'm a frontend dev with React experience, want to learn backend + system design",
    "Complete beginner, want to get into data analysis for a marketing career switch",
  ];

  function saveKey() {
    if (!keyInput.trim()) return;
    localStorage.setItem("claude_api_key", keyInput.trim());
    setApiKey(keyInput.trim());
  }

  async function handleGenerate(text) {
    setError("");
    setStage("loading");
    try {
      const extractedProfile = await askClaude(apiKey, PROFILE_SYSTEM, text);
      setProfile(extractedProfile);
      const generatedPath = await askClaude(
        apiKey,
        PATH_SYSTEM,
        `Learner profile: ${JSON.stringify(extractedProfile)}`
      );
      setPath(generatedPath);
      const initialStatus = {};
      generatedPath.milestones.forEach((m) => (initialStatus[m.id] = "todo"));
      setStatusById(initialStatus);
      setStage("path");
    } catch (e) {
      console.error(e);
      setError("Something went wrong: " + e.message);
      setStage("intake");
    }
  }

  async function handleRegenerate() {
    if (!feedback.trim()) return;
    setRegenLoading(true);
    setError("");
    try {
      const progressSummary = path.milestones
        .map((m) => `${m.title} [${statusById[m.id]}]`)
        .join(", ");
      const generatedPath = await askClaude(
        apiKey,
        PATH_SYSTEM,
        `Learner profile: ${JSON.stringify(profile)}\nPrior path progress: ${progressSummary}\nLearner feedback to incorporate: "${feedback}"\nRegenerate an updated path.`
      );
      setPath(generatedPath);
      const newStatus = {};
      generatedPath.milestones.forEach((m) => {
        newStatus[m.id] = statusById[m.id] || "todo";
      });
      setStatusById(newStatus);
      setFeedback("");
      setSelected(null);
    } catch (e) {
      console.error(e);
      setError("Couldn't update the path: " + e.message);
    }
    setRegenLoading(false);
  }

  async function handleAsk(milestone) {
    if (!qInput.trim()) return;
    setQLoading(true);
    const question = qInput;
    setQInput("");
    try {
      const answer = await askClaude(
        apiKey,
        EXPLAIN_SYSTEM,
        `Learner profile: ${JSON.stringify(profile)}\nMilestone in question: ${JSON.stringify(
          milestone
        )}\nFull path titles: ${path.milestones.map((m) => m.title).join(", ")}\nQuestion: ${question}`,
        { json: false }
      );
      setQa((prev) => ({
        ...prev,
        [milestone.id]: [...(prev[milestone.id] || []), { q: question, a: answer }],
      }));
    } catch (e) {
      console.error(e);
      setQa((prev) => ({
        ...prev,
        [milestone.id]: [...(prev[milestone.id] || []), { q: question, a: "(couldn't fetch an answer)" }],
      }));
    }
    setQLoading(false);
  }

  const total = path?.milestones?.length || 0;
  const done = Object.values(statusById).filter((s) => s === "done").length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div
      style={{
        fontFamily: FONT_BODY,
        background: C.bg,
        color: C.text,
        minHeight: "100vh",
        width: "100%",
        padding: 0,
        overflow: "hidden",
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Newsreader:ital,wght@0,400;0,500;0,600;1,400&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');
        * { box-sizing: border-box; }
        button { font-family: ${FONT_BODY}; cursor: pointer; }
        input, textarea { font-family: ${FONT_BODY}; }
        .fade-in { animation: fadeIn 0.4s ease; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(6px);} to { opacity:1; transform: translateY(0);} }
        .pulse { animation: pulse 1.4s ease-in-out infinite; }
        @keyframes pulse { 0%,100%{opacity:.5} 50%{opacity:1} }
        ::-webkit-scrollbar { width: 8px; height: 8px; }
        ::-webkit-scrollbar-thumb { background: ${C.line}; border-radius: 8px; }
      `}</style>

      {!apiKey && (
        <div style={{ padding: "48px 40px", maxWidth: 560, margin: "0 auto" }} className="fade-in">
          <div style={{ fontFamily: FONT_MONO, fontSize: 12, letterSpacing: 2, color: C.amber, marginBottom: 10 }}>
            SETUP
          </div>
          <h1 style={{ fontFamily: FONT_DISPLAY, fontSize: 28, fontWeight: 500, marginBottom: 14 }}>
            Enter your free Gemini API key
          </h1>
          <p style={{ color: C.textDim, fontSize: 14, lineHeight: 1.6, marginBottom: 18 }}>
            Get a free key from{" "}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" style={{ color: C.teal }}>
              aistudio.google.com/apikey
            </a>{" "}
            (no card needed on the free tier). It's stored only in your browser (localStorage), never sent anywhere else.
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="AIzaSy..."
              type="password"
              style={{
                flex: 1,
                background: C.bgPanel,
                border: `1px solid ${C.line}`,
                borderRadius: 8,
                padding: "10px 12px",
                color: C.text,
                fontSize: 14,
                outline: "none",
              }}
              onKeyDown={(e) => e.key === "Enter" && saveKey()}
            />
            <button
              onClick={saveKey}
              style={{
                background: C.amber,
                color: "#1a1206",
                border: "none",
                borderRadius: 8,
                padding: "10px 18px",
                fontWeight: 600,
                fontSize: 14,
              }}
            >
              Save
            </button>
          </div>
        </div>
      )}

      {apiKey && stage === "intake" && (
        <div style={{ padding: "48px 40px", maxWidth: 640, margin: "0 auto" }} className="fade-in">
          <div style={{ fontFamily: FONT_MONO, fontSize: 12, letterSpacing: 2, color: C.amber, marginBottom: 10 }}>
            LEARNING PATH RECOMMENDER
          </div>
          <h1 style={{ fontFamily: FONT_DISPLAY, fontSize: 34, fontWeight: 500, lineHeight: 1.2, margin: "0 0 14px" }}>
            Tell me where you want to get to.
          </h1>
          <p style={{ color: C.textDim, fontSize: 15, lineHeight: 1.6, marginBottom: 28 }}>
            Describe your goal, your background, and roughly what you already know — in your own words.
            I'll build you a sequenced roadmap with real prerequisites, not just a course list.
          </p>
          <textarea
            value={goalText}
            onChange={(e) => setGoalText(e.target.value)}
            placeholder="e.g. I've done a couple of Python courses and built small scripts at work, and I want to move into data science within a year..."
            rows={5}
            style={{
              width: "100%",
              background: C.bgPanel,
              border: `1px solid ${C.line}`,
              borderRadius: 10,
              padding: 16,
              color: C.text,
              fontSize: 15,
              resize: "vertical",
              outline: "none",
            }}
          />
          <div style={{ display: "flex", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
            {examplePrompts.map((p) => (
              <button
                key={p}
                onClick={() => setGoalText(p)}
                style={{
                  background: "transparent",
                  border: `1px solid ${C.line}`,
                  color: C.textFaint,
                  borderRadius: 20,
                  padding: "6px 12px",
                  fontSize: 12,
                }}
              >
                {p.slice(0, 42)}…
              </button>
            ))}
          </div>
          {error && <div style={{ color: C.danger, fontSize: 13, marginTop: 12 }}>{error}</div>}
          <button
            onClick={() => goalText.trim() && handleGenerate(goalText)}
            disabled={!goalText.trim()}
            style={{
              marginTop: 20,
              background: goalText.trim() ? C.amber : C.line,
              color: goalText.trim() ? "#1a1206" : C.textFaint,
              border: "none",
              borderRadius: 10,
              padding: "12px 22px",
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            Chart my path →
          </button>
        </div>
      )}

      {stage === "loading" && (
        <div
          style={{
            minHeight: 500,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          <div className="pulse" style={{ fontFamily: FONT_MONO, color: C.amber, fontSize: 13, letterSpacing: 1.5 }}>
            READING YOUR GOAL…
          </div>
          <div style={{ color: C.textFaint, fontSize: 13 }}>Building learner profile, then sequencing your roadmap</div>
        </div>
      )}

      {stage === "path" && path && (
        <div className="fade-in" style={{ display: "flex", minHeight: "100vh", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 620px", padding: "28px 24px", borderRight: `1px solid ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
              <div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: 2, color: C.textFaint }}>
                  YOUR ROADMAP
                </div>
                <h2 style={{ fontFamily: FONT_DISPLAY, fontSize: 24, margin: "4px 0 0", fontWeight: 500 }}>
                  {path.title}
                </h2>
              </div>
              <button
                onClick={() => {
                  setStage("intake");
                  setPath(null);
                  setSelected(null);
                }}
                style={{ background: "transparent", border: `1px solid ${C.line}`, color: C.textDim, borderRadius: 8, padding: "6px 10px", fontSize: 12 }}
              >
                Start over
              </button>
            </div>

            <RoadmapSVG
              milestones={path.milestones}
              statusById={statusById}
              selected={selected}
              onSelect={setSelected}
            />

            <div style={{ marginTop: 20, background: C.bgPanel, border: `1px solid ${C.line}`, borderRadius: 10, padding: 14 }}>
              <div style={{ fontSize: 12, color: C.textDim, marginBottom: 8 }}>
                Path not quite right? Give feedback and I'll regenerate it.
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder="e.g. this is too slow-paced, skip the basics"
                  style={{
                    flex: 1,
                    background: C.bgPanelAlt,
                    border: `1px solid ${C.line}`,
                    borderRadius: 8,
                    padding: "8px 10px",
                    color: C.text,
                    fontSize: 13,
                    outline: "none",
                  }}
                  onKeyDown={(e) => e.key === "Enter" && handleRegenerate()}
                />
                <button
                  onClick={handleRegenerate}
                  disabled={regenLoading || !feedback.trim()}
                  style={{
                    background: feedback.trim() ? C.teal : C.line,
                    color: feedback.trim() ? "#06211d" : C.textFaint,
                    border: "none",
                    borderRadius: 8,
                    padding: "8px 14px",
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {regenLoading ? "Updating…" : "Update path"}
                </button>
              </div>
              {error && <div style={{ color: C.danger, fontSize: 12, marginTop: 8 }}>{error}</div>}
            </div>
          </div>

          <div style={{ flex: "1 1 320px", padding: "28px 24px", background: C.bgPanelAlt }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: 2, color: C.textFaint, marginBottom: 10 }}>
              PROGRESS
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
              <span style={{ fontFamily: FONT_DISPLAY, fontSize: 30 }}>{pct}%</span>
              <span style={{ color: C.textDim, fontSize: 13 }}>
                {done} of {total} milestones
              </span>
            </div>
            <div style={{ height: 8, background: C.line, borderRadius: 6, overflow: "hidden", marginBottom: 24 }}>
              <div style={{ height: "100%", width: `${pct}%`, background: C.teal, transition: "width .4s" }} />
            </div>

            {profile && (
              <div style={{ marginBottom: 24 }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: 2, color: C.textFaint, marginBottom: 8 }}>
                  LEARNER PROFILE
                </div>
                <div style={{ fontSize: 13, color: C.textDim, lineHeight: 1.7 }}>
                  <div><b style={{ color: C.text }}>Level:</b> {profile.experienceLevel}</div>
                  <div><b style={{ color: C.text }}>Interests:</b> {profile.interests?.join(", ")}</div>
                  <div><b style={{ color: C.text }}>Goal:</b> {profile.goal}</div>
                </div>
              </div>
            )}

            <div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: 2, color: C.textFaint, marginBottom: 8 }}>
              {selected ? "MILESTONE" : "SELECT A NODE"}
            </div>
            {!selected && (
              <div style={{ color: C.textFaint, fontSize: 13 }}>
                Click any node on the roadmap to see why it was recommended, mark progress, or ask a question about it.
              </div>
            )}
            {selected && (
              <MilestoneDetail
                milestone={path.milestones.find((m) => m.id === selected)}
                status={statusById[selected]}
                onStatus={(s) => setStatusById((prev) => ({ ...prev, [selected]: s }))}
                qa={qa[selected] || []}
                qInput={qInput}
                setQInput={setQInput}
                qLoading={qLoading}
                onAsk={() => handleAsk(path.milestones.find((m) => m.id === selected))}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RoadmapSVG({ milestones, statusById, selected, onSelect }) {
  const { pos, width, height } = layoutMilestones(milestones);
  return (
    <div style={{ overflowX: "auto", border: `1px solid ${C.line}`, borderRadius: 10, background: C.bgPanel, marginTop: 14 }}>
      <svg width={Math.max(width, 560)} height={height} style={{ display: "block" }}>
        {milestones.map((m) =>
          (m.prerequisites || []).map((pid) => {
            const a = pos[pid];
            const b = pos[m.id];
            if (!a || !b) return null;
            const midX = (a.x + b.x) / 2;
            return (
              <path
                key={`${pid}-${m.id}`}
                d={`M ${a.x + 78} ${a.y + 22} C ${midX} ${a.y + 22}, ${midX} ${b.y + 22}, ${b.x} ${b.y + 22}`}
                stroke={C.line}
                strokeWidth={1.5}
                fill="none"
              />
            );
          })
        )}
        {milestones.map((m) => {
          const p = pos[m.id];
          if (!p) return null;
          const meta = TYPE_META[m.type] || TYPE_META.course;
          const status = statusById[m.id];
          const isSel = selected === m.id;
          const fill = status === "done" ? C.tealSoft : status === "active" ? C.amberSoft : C.bgPanelAlt;
          const stroke = isSel ? C.amber : status === "done" ? C.teal : C.line;
          return (
            <g
              key={m.id}
              transform={`translate(${p.x},${p.y})`}
              onClick={() => onSelect(m.id)}
              style={{ cursor: "pointer" }}
            >
              <rect width={172} height={64} rx={10} fill={fill} stroke={stroke} strokeWidth={isSel ? 2 : 1} />
              <circle cx={14} cy={16} r={5} fill={meta.color} />
              <text x={26} y={20} fontSize={9} fontFamily={FONT_MONO} fill={C.textFaint} letterSpacing={1}>
                {meta.label.toUpperCase()}
              </text>
              <text x={12} y={38} fontSize={12} fontFamily={FONT_BODY} fontWeight={600} fill={C.text}>
                {truncate(m.title, 22)}
              </text>
              <text x={12} y={54} fontSize={10} fontFamily={FONT_BODY} fill={C.textFaint}>
                {status === "done" ? "✓ done" : m.estTime}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function truncate(s, n) {
  if (!s) return "";
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function MilestoneDetail({ milestone, status, onStatus, qa, qInput, setQInput, qLoading, onAsk }) {
  if (!milestone) return null;
  const meta = TYPE_META[milestone.type] || TYPE_META.course;
  return (
    <div className="fade-in">
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span style={{ width: 8, height: 8, borderRadius: 4, background: meta.color, display: "inline-block" }} />
        <span style={{ fontSize: 11, color: C.textFaint, fontFamily: FONT_MONO, letterSpacing: 1 }}>
          {meta.label.toUpperCase()} · {milestone.estTime}
        </span>
      </div>
      <div style={{ fontFamily: FONT_DISPLAY, fontSize: 18, marginBottom: 8 }}>{milestone.title}</div>
      <div style={{ fontSize: 13, color: C.textDim, lineHeight: 1.6, marginBottom: 14 }}>{milestone.why}</div>

      <div style={{ display: "flex", gap: 6, marginBottom: 18 }}>
        {["todo", "active", "done"].map((s) => (
          <button
            key={s}
            onClick={() => onStatus(s)}
            style={{
              flex: 1,
              padding: "6px 0",
              fontSize: 12,
              borderRadius: 6,
              border: `1px solid ${status === s ? C.amber : C.line}`,
              background: status === s ? C.amberSoft : "transparent",
              color: status === s ? C.amber : C.textDim,
            }}
          >
            {s === "todo" ? "To do" : s === "active" ? "In progress" : "Done"}
          </button>
        ))}
      </div>

      <div style={{ fontFamily: FONT_MONO, fontSize: 11, letterSpacing: 2, color: C.textFaint, marginBottom: 8 }}>
        ASK ABOUT THIS
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10, maxHeight: 180, overflowY: "auto" }}>
        {qa.map((item, i) => (
          <div key={i} style={{ fontSize: 12.5 }}>
            <div style={{ color: C.text, marginBottom: 2 }}>you: {item.q}</div>
            <div style={{ color: C.textDim, lineHeight: 1.5 }}>{item.a}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onAsk()}
          placeholder="e.g. why not skip this?"
          style={{
            flex: 1,
            background: C.bgPanel,
            border: `1px solid ${C.line}`,
            borderRadius: 8,
            padding: "7px 10px",
            color: C.text,
            fontSize: 12.5,
            outline: "none",
          }}
        />
        <button
          onClick={onAsk}
          disabled={qLoading || !qInput.trim()}
          style={{
            background: C.teal,
            color: "#06211d",
            border: "none",
            borderRadius: 8,
            padding: "7px 12px",
            fontSize: 12.5,
            fontWeight: 600,
            opacity: qLoading ? 0.6 : 1,
          }}
        >
          {qLoading ? "…" : "Ask"}
        </button>
      </div>
    </div>
  );
}
