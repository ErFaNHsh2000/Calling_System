import DisplayPage from "./pages/DisplayPage";
import OperatorPage from "./pages/OperatorPage";

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/operator") return <OperatorPage />;
  return <DisplayPage />;
}
