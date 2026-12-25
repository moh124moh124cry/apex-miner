"use client";

import "./globals.css";
import Script from "next/script";
import {useEffect,useState} from 'react';
import { TonConnectUIProvider } from "@tonconnect/ui-react";

const appUrl =
  process.env.NEXT_PUBLIC_APP_URL ||
  "https://apex-miner.vercel.app";

const tonConnectManifestUrl =
  `${appUrl.replace(/\/$/, "")}/tonconnect-manifest.json`;

export default function RootLayout({ children }) {
  const [native,setNative]=useState(false);
  useEffect(()=>{
    let n=0;const timer=setInterval(()=>{if(window.Telegram?.WebApp?.initData){setNative(true);clearInterval(timer);}else if(++n>16)clearInterval(timer);},250);
    return()=>clearInterval(timer);
  },[]);
  return (
    <html lang="en">
      <head>
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/apxn-icon-192.png" />
        <link rel="apple-touch-icon" href="/apxn-icon-192.png" />
        <meta name="theme-color" content="#080e24" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <script src="/apxn-install.js" defer></script>
        <script
          src="https://telegram.org/js/telegram-web-app.js"
          async
        ></script>
      </head>

      <body>
        <TonConnectUIProvider
          manifestUrl={tonConnectManifestUrl}
        >
          {children}
        </TonConnectUIProvider>

        {native&&<Script
          id="monetag-sdk"
          src="https://libtl.com/sdk.js"
          data-zone="11803132"
          data-sdk="show_11803132"
          strategy="afterInteractive"
        />}
      </body>
    </html>
  );
}
