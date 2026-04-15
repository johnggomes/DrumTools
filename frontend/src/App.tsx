import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, Route, Switch } from "wouter";
import { Layout } from "./components/Layout";
import { Toaster } from "./components/ui/toaster";
import Home from "./pages/Home";
import Jobs from "./pages/Jobs";
import Player from "./pages/Player";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 5_000 } },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <Layout>
          <Switch>
            <Route path="/" component={Home} />
            <Route path="/jobs" component={Jobs} />
            <Route path="/jobs/:id" component={Player} />
            <Route>
              <div className="flex items-center justify-center h-full text-muted-foreground">
                Page not found.
              </div>
            </Route>
          </Switch>
        </Layout>
      </Router>
      <Toaster />
    </QueryClientProvider>
  );
}
