import "@fontsource-variable/anek-latin/wdth.css";
import "@fontsource-variable/anek-bangla/wdth.css";
import "./styles.css";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Link, Route, Switch } from "wouter";
import { AuthPage } from "./site/AuthPage";
import { JoinPage } from "./site/JoinPage";
import { Landing } from "./site/Landing";
import { ForgotPage, ResetPage } from "./site/ResetPages";
import { Toasts } from "./ui/toast";

const Workspace = lazy(() => import("./app/Workspace"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={<p className="screen-note" role="status">Opening…</p>}>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/login">
          <AuthPage key="login" mode="login" />
        </Route>
        <Route path="/signup">
          <AuthPage key="signup" mode="signup" />
        </Route>
        <Route path="/forgot" component={ForgotPage} />
        <Route path="/reset" component={ResetPage} />
        <Route path="/join/:token">{({ token }) => <JoinPage token={token} />}</Route>
        <Route path="/w/:id/*?">{({ id }) => <Workspace key={id} id={id} />}</Route>
        <Route>
          <main className="centered">
            <h1>This page does not exist</h1>
            <p>The link may be old or mistyped. <Link href="/">Go to the start page</Link></p>
          </main>
        </Route>
      </Switch>
    </Suspense>
    <Toasts />
  </StrictMode>,
);
