'use client';
import {useEffect,useState} from 'react';
import PwaInstall from '../components/PwaInstall';
import {checkPwaSession} from '../pwa-client';
export default function InstallPage(){
  const [gate,setGate]=useState('disabled');
  useEffect(()=>{checkPwaSession().then(r=>setGate(r.enabled?'login':'disabled')).catch(()=>setGate('disabled'));},[]);
  return <PwaInstall installPage gate={gate}/>;
}
