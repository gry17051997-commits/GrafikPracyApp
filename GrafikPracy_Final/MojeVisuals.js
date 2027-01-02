import React from 'react';
import {Image,StyleSheet,View} from 'react-native';

// One bundled, unmodified user-provided photo for the tab icon and watermark.
const truck=require('./assets/moje-truck.png');
const decorative={accessible:false,accessibilityElementsHidden:true,importantForAccessibility:'no-hide-descendants','aria-hidden':true};

// Keep the same 25px icon row height as the other tab icons. Contain preserves
// the full vehicle silhouette rather than stretching or cropping the photo.
export function MojeTruckIcon(){
  return React.createElement(Image,{...decorative,testID:'moje-truck-icon',source:truck,resizeMode:'contain',fadeDuration:0,style:S.icon});
}

// This opaque, static layer sits behind only the authorized active MOJE view.
// The existing application background stays mounted underneath it. No theme
// state, transition timer, or image-source swap is involved.
export function MojeBackdrop(){
  return React.createElement(View,{...decorative,testID:'moje-backdrop',pointerEvents:'none',style:S.backdrop},
    React.createElement(View,{style:S.panel}),
    React.createElement(Image,{...decorative,source:truck,resizeMode:'contain',fadeDuration:0,style:S.watermark}),
    React.createElement(View,{style:S.accent})
  );
}

const S=StyleSheet.create({
  icon:{width:38,maxWidth:'100%',height:25},
  backdrop:{...StyleSheet.absoluteFillObject,backgroundColor:'#090f17',overflow:'hidden'},
  panel:{position:'absolute',top:'17%',left:0,right:0,bottom:'14%',backgroundColor:'#101a27',opacity:0.72},
  watermark:{position:'absolute',alignSelf:'center',width:'92%',maxWidth:760,height:'48%',bottom:'8%',opacity:0.12},
  accent:{position:'absolute',top:0,left:0,right:0,height:2,backgroundColor:'#d69a37',opacity:0.55}
});
