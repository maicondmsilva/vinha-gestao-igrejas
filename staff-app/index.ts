import {registerRootComponent} from 'expo';
import * as SplashScreen from 'expo-splash-screen';

// A tela verde do sistema fica até a abertura animada aparecer (ver src/Opening.tsx).
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

import App from './App';

registerRootComponent(App);
