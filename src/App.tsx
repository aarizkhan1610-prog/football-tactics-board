import "./App.css";
import { VideoStage } from "./components/VideoStage";
import { Dock } from "./components/Dock";

function App() {
  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Tactics Board</h1>
          <p>Load match footage, analyze the game, and log key moments on the timeline.</p>
        </div>
      </header>

      <div className="app-body">
        <main className="app-main">
          <VideoStage />
        </main>
        <aside className="app-dock-wrap">
          <Dock />
        </aside>
      </div>
    </div>
  );
}

export default App;
