
import express from "express";
import cors from "cors";
import path from "node:path";
import prisma from "./config/prisma.js";
import authRoutes from "./modules/auth/auth.routes.js";
import { authMiddleware } from "./middlewares/auth.middleware.js";
import notesRoutes from "./modules/notes/notes.routes.js";
import tasksRoutes from "./modules/tasks/tasks.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import materialsRoutes from "./modules/materials/materials.routes.js";
import quizzesRoutes from "./modules/quizzes/quizzes.routes.js";
import flashcardsRoutes from "./modules/flashcards/flashcards.routes.js";
import aiSummarizerRoutes from "./modules/ai-summarizer/ai-summarizer.routes.js";
import studyAssistantRoutes from "./modules/study-assistant/study-assistant.routes.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use("/uploads", express.static(path.resolve("uploads")));

// Root welcome & API status page
app.get("/", (_req, res) => {
  res.status(200).send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>AI Study Hub Backend</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; padding: 40px 20px; line-height: 1.6; }
        .container { max-width: 680px; margin: 0 auto; background: #1e293b; padding: 32px; border-radius: 16px; box-shadow: 0 10px 25px rgba(0,0,0,0.4); border: 1px solid #334155; }
        .badge { display: inline-block; background: #10b981; color: #022c22; font-weight: 700; padding: 4px 12px; border-radius: 9999px; font-size: 13px; margin-bottom: 12px; }
        h1 { margin: 0 0 12px; font-size: 26px; color: #ffffff; }
        p { color: #94a3b8; font-size: 15px; margin: 0 0 20px; }
        .card { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 16px; margin-bottom: 20px; }
        .endpoint { display: flex; align-items: center; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #1e293b; font-size: 14px; }
        .endpoint:last-child { border-bottom: none; }
        .method { font-weight: bold; padding: 2px 8px; border-radius: 6px; font-size: 12px; }
        .get { background: #0284c7; color: white; }
        .post { background: #16a34a; color: white; }
        .route { font-family: monospace; color: #38bdf8; text-decoration: none; }
        .route:hover { text-decoration: underline; }
        .btn { display: inline-block; background: #6366f1; color: white; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: 600; margin-top: 10px; }
        .btn:hover { background: #4f46e5; }
      </style>
    </head>
    <body>
      <div class="container">
        <span class="badge">● Server Active</span>
        <h1>AI Study Hub - Backend API</h1>
        <p>Your standalone Express backend server is running successfully on port 5000! This is an API server that provides JSON data.</p>
        
        <div class="card">
          <div class="endpoint">
            <div><span class="method get">GET</span> <a class="route" href="/api/health">/api/health</a></div>
            <span style="color:#94a3b8">Health Check (Clickable)</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <a class="route" href="/api/dashboard">/api/dashboard</a></div>
            <span style="color:#94a3b8">Dashboard Stats (Token Required)</span>
          </div>
          <div class="endpoint">
            <div><span class="method post">POST</span> <span class="route">/api/auth/register</span></div>
            <span style="color:#94a3b8">Register User</span>
          </div>
          <div class="endpoint">
            <div><span class="method post">POST</span> <span class="route">/api/auth/login</span></div>
            <span style="color:#94a3b8">User Login</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/auth/me</span></div>
            <span style="color:#94a3b8">Current User Profile (Token Required)</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/notes</span></div>
            <span style="color:#94a3b8">Notes Management</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/tasks</span></div>
            <span style="color:#94a3b8">Tasks & Deadlines</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/materials</span></div>
            <span style="color:#94a3b8">Study Materials & PDFs</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/quizzes</span></div>
            <span style="color:#94a3b8">Quizzes Management</span>
          </div>
          <div class="endpoint">
            <div><span class="method get">GET</span> <span class="route">/api/flashcards</span></div>
            <span style="color:#94a3b8">Flashcards Management</span>
          </div>
          <div class="endpoint">
            <div><span class="method post">POST</span> <span class="route">/api/ai-summarizer/*</span></div>
            <span style="color:#94a3b8">AI Summarizer (Text/Note/Material)</span>
          </div>
          <div class="endpoint">
            <div><span class="method post">POST</span> <span class="route">/api/study-assistant/ask</span></div>
            <span style="color:#94a3b8">AI Study Assistant Q&A</span>
          </div>
        </div>

        <p style="font-size: 13px; color: #64748b;">
          💡 To view the Frontend UI, run <code>npm run dev</code> in another terminal and open <code>http://localhost:3000</code>.
        </p>
      </div>
    </body>
    </html>
  `);
});

app.use("/api/auth", authRoutes);

app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "AI Study Hub API is running",
  });
});

app.get("/api/auth/me", authMiddleware, async (req, res) => {
  const authReq = req as import("./middlewares/auth.middleware.js").AuthRequest;

  try {
    const user = authReq.userId
      ? await prisma.user.findUnique({
          where: { id: authReq.userId },
          select: {
            id: true,
            name: true,
            email: true,
            createdAt: true,
            updatedAt: true,
          },
        })
      : null;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Authentication successful",
      userId: user.id,
      user,
    });
  } catch (error) {
    console.error("Auth /me error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch authenticated user details",
    });
  }
});

app.use("/api/notes", notesRoutes);
app.use("/api/tasks", tasksRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/materials", materialsRoutes);
app.use("/api/quizzes", quizzesRoutes);
app.use("/api/flashcards", flashcardsRoutes);
app.use("/api/ai-summarizer", aiSummarizerRoutes);
app.use("/api/study-assistant", studyAssistantRoutes);

// 404 handler for unknown routes
app.use((_req, res) => {
  return res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// Global error handler (malformed JSON, upload limits, unexpected errors)
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === "entity.parse.failed" || err instanceof SyntaxError) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON payload in request body",
    });
  }
  if (err?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      success: false,
      message: "Uploaded file exceeds the permitted backend size limit",
    });
  }
  console.error("Unhandled Express error:", err);
  return res.status(err?.status || 500).json({
    success: false,
    message: err?.message || "Internal server error",
  });
});

export default app;
