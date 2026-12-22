import { Navigate, Route, Routes } from "react-router";
import { GuestRoute, ProtectedRoute } from "./auth/ProtectedRoute";
import { HomePage } from "./pages/HomePage";
import { AppShell } from "./components/AppShell";
import { ChatPage } from "./pages/ChatPage";
import { DocumentDetailPage } from "./pages/DocumentDetailPage";
import { LibraryPage } from "./pages/LibraryPage";
import { LoginPage } from "./pages/Login";
import { RegisterPage } from "./pages/Register";

export function App() {
  return (
    <Routes>
      <Route element={<GuestRoute />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
      </Route>
      <Route element={<ProtectedRoute />}>
        <Route element={<AppShell />}>
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:threadId" element={<ChatPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/library/:documentId" element={<DocumentDetailPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
