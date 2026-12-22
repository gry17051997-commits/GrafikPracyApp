import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {apiMe, apiGetMyGps, API_TOKEN_KEY} from './apiClient';
import {handleWidgetTask, readWidget} from './widgetData';
import {GrafikTerazWidget, GrafikAutoWidget, GrafikRaportWidget} from './widgets';

const components = {
  GrafikTeraz: GrafikTerazWidget,
  GrafikAuto: GrafikAutoWidget,
  GrafikRaport: GrafikRaportWidget
};

const source = {
  getState: async () => JSON.parse(await AsyncStorage.getItem('grafik-pracy-v5')),
  getToken: () => AsyncStorage.getItem(API_TOKEN_KEY),
  getUser: apiMe,
  getVehicle: apiGetMyGps
};

export async function buildWidgetData(name) {
  // Return a neutral view before the native headless task times out.
  let timer;
  try {
    const timeout = new Promise(resolve => {
      timer = setTimeout(() => resolve({message:'Brak połączenia'}), 12000);
    });
    return await Promise.race([readWidget(name, source), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function widgetTaskHandler(props) {
  return handleWidgetTask(props, buildWidgetData, (name, data) => {
    const Widget = components[name];
    props.renderWidget(<Widget data={data}/>);
  });
}
