import "antd/dist/reset.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App as AntdApp, ConfigProvider, theme } from "antd";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import { AuthProvider } from "./auth/AuthContext.tsx";
import { I18nProvider, useI18n } from "./preferences/I18nContext.tsx";
import { ThemeProvider, useThemeMode } from "./preferences/ThemeContext.tsx";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

function BodyThemeSync() {
  const { token } = theme.useToken();

  useEffect(() => {
    document.documentElement.style.scrollbarGutter = "stable";
    document.body.style.backgroundColor = token.colorBgLayout;
    document.body.style.color = token.colorText;
  }, [token.colorBgLayout, token.colorText]);

  return null;
}

function ThemedRoot() {
  const { antdLocale } = useI18n();
  const { algorithm } = useThemeMode();
  const baseToken = theme.getDesignToken({ algorithm });

  return (
    <ConfigProvider
      locale={antdLocale}
      theme={{
        algorithm,
        components: {
          Breadcrumb: {
            fontSize: 13,
            itemColor: baseToken.colorTextSecondary,
            linkColor: baseToken.colorTextSecondary,
            separatorColor: baseToken.colorTextQuaternary,
            lastItemColor: baseToken.colorText,
            linkHoverColor: baseToken.colorText,
          },
        },
      }}
    >
      <BodyThemeSync />
      <AntdApp>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <AuthProvider>
              <App />
            </AuthProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </AntdApp>
    </ConfigProvider>
  );
}

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element #root not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <I18nProvider>
        <ThemedRoot />
      </I18nProvider>
    </ThemeProvider>
  </StrictMode>,
);
